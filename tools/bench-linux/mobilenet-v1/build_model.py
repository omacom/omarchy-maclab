"""Compile the three ANE programs from the bench-3 model generator."""
import argparse
import hashlib
import importlib.util
import json
import os
import io
import lzma
import tarfile
import tempfile
from pathlib import Path
import subprocess
import sys

import numpy as np


def pinned_generator(path):
    spec = importlib.util.spec_from_file_location("maclab_mobilenet", path)
    generator = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(generator)
    expected = "f88cb406f7fe4a6db0351b4857e4c1569a02d00441f67c18edbbc04d9cc4e1b0"
    if hashlib.sha256(generator.model()).hexdigest() != expected:
        raise ValueError("the model differs from the bench-3 MobileNet")
    return generator


def weight_values(weights, shape, fan_in):
    count = int(np.prod(shape))
    # Weights.take returns a Core ML WeightParams message with a single
    # float16Value field. Its length-delimited payload is the final 2*N bytes.
    field = weights.take(count, fan_in)
    return np.frombuffer(field[-2 * count:], dtype="<f2").reshape(shape)


def sources(compiler, generator, root):
    sys.path.insert(0, str(compiler / "tools/h13-mobilenet"))
    from mobilenet import ane_layers
    sys.path.insert(0, str(compiler / "tools/h13-conv-bench"))
    from milgen import conv_mil

    seed = generator.Weights()
    layers = ane_layers(head="ane", frame="native", relu6=False)
    params = []
    ci = 3
    for i, layer in enumerate(layers):
        co = generator.CLASSES if i == len(layers) - 1 else layer["cout"]
        k = layer["k"]
        per = ci // layer["g"]
        w = weight_values(seed, (co, per, k, k), per * k * k)
        b = weight_values(seed, (co,), 10000)
        if co < layer["cout"]:
            pad = layer["cout"] - co
            w = np.pad(w, ((0, pad), (0, 0), (0, 0), (0, 0)))
            b = np.pad(b, (0, pad))
        params.append({"w": w, "b": b})
        ci = layer["cout"]
    # Independent CPU reference: follow the original pooling-before-classifier
    # graph. Round the trunk activations to fp16 at each layer boundary.
    from chain import chain_ref
    references = []
    for pattern in (False, True):
        image = np.zeros((3, 224, 224), dtype="<f2")
        if pattern:
            image.flat[:] = ((np.arange(image.size) % 257 - 128) / 128).astype("<f2")
        trunk = chain_ref(image, layers[:-1], params[:-1])[-1].astype("<f2").astype("d")
        features = trunk.mean(axis=(1, 2))
        weights = params[-1]["w"][:1000, :, 0, 0].astype("d")
        logits = weights @ features + params[-1]["b"][:1000].astype("d")
        probabilities = np.exp(logits - logits.max())
        references.append((probabilities / probabilities.sum()).astype("<f4"))
    (root / "probabilities.f32").write_bytes(b"".join(v.tobytes() for v in references))
    network = conv_mil(layers, (3, 224, 224), str(root / "network"), weights=params)[0]
    pool_weights = np.zeros((16, 64, 1, 1), dtype="<f2")
    pool_weights[0, :49] = 1 / 49
    layer = {"cout": 16, "k": 1, "s": 1, "g": 1, "bias": False, "relu": False, "pad": "valid"}
    pool = conv_mil([layer], (64, 32, 32), str(root / "pool"), weights=[{"w": pool_weights}])[0]
    softmax = root / "softmax/softmax.mil"
    softmax.parent.mkdir(exist_ok=True)
    softmax.write_text("""program(1.3)
[buildInfo = dict<string, string>({})]
{
func main<ios18>(tensor<fp16,[1,1000]> x) {
tensor<fp16,[1,1000]> y=softmax(x=x,axis=int32(-1));
} -> (y);
}
""")
    return [(Path(network), "linked-ring"), (Path(pool), "per-op"), (softmax, "spatial")]


def build(repository, generator, root, out):
    revision = "5521867af9ff25bfe4986a804f509ea70276e586"
    compiler = root / "compiler"
    compiler.mkdir()
    archive = root / "compiler.tar"
    subprocess.run(["git", "-C", repository, "archive", "--format=tar", "-o", archive, revision], check=True)
    subprocess.run(["tar", "-xf", archive, "-C", compiler], check=True)
    subprocess.run(["make", "-C", compiler, "build/mil-hwxc"], check=True)
    stages = sources(compiler, generator, root)
    env = dict(os.environ, MILHWXC_H13_CONV_GENERIC="1", MILHWXC_H14_CONV_GENERIC="1")
    files = {"model/probabilities.f32": root / "probabilities.f32"}
    for target in ("H13", "H14"):
        for source, schedule in stages:
            stage = source.parent.name
            dest = root / target / stage
            dest.parent.mkdir(exist_ok=True)
            subprocess.run([str(compiler / "build/mil-hwxc"), "--target", target, "--schedule", schedule,
                            "--mil", str(source), "--model-root", str(source.parent), "--output", str(dest)],
                           env=env, check=True, stdout=subprocess.DEVNULL)
            manifest = json.loads((dest / "manifest.json").read_text())
            record, = manifest["kernels" if schedule == "spatial" else "programs"]
            files[f"model/{target}/{stage}.anec"] = dest / record["file"]
    with lzma.open(out, "wb", preset=6) as compressed:
        with tarfile.open(fileobj=compressed, mode="w|", format=tarfile.USTAR_FORMAT) as archive:
            for name, path in sorted(files.items()):
                data = path.read_bytes()
                entry = tarfile.TarInfo(name)
                entry.size = len(data)
                entry.mode = 0o644
                archive.addfile(entry, io.BytesIO(data))
                print(hashlib.sha256(data).hexdigest(), name)
    expected = "61e0f0c4af54b7cd9da39e21a36da6777f89371ce7e16f1d3670a588a4789100"
    if hashlib.sha256(out.read_bytes()).hexdigest() != expected:
        raise ValueError("the compiled model archive differs from the qualified input")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("compiler", type=Path, help="Aurora mil-hwx-compiler repository containing the pinned revision")
    parser.add_argument("out", type=Path, help="output .tar.xz")
    args = parser.parse_args()
    generator = Path(__file__).resolve().parents[2] / "bench-macos/ane-bench/mobilenet_v1.py"
    # Keep a previous qualified archive if the compiler or the digest check fails.
    with tempfile.TemporaryDirectory() as scratch, tempfile.TemporaryDirectory(dir=args.out.parent) as staging:
        candidate = Path(staging) / "mobilenet-v1.tar.xz"
        build(args.compiler.resolve(), pinned_generator(generator), Path(scratch), candidate)
        candidate.replace(args.out)
