# MobileNet v1 on the Linux Neural Engine

The M1 Pro J314s and M2 Max J416c run the same seed, 224×224 input, weights and 1,000 classes as the Core ML benchmark. The Linux model archive contains the network, pooling and softmax ANEC files for each chip, plus two reference probability vectors. The executable lives in a separate archive and links Aurora libane at build time.

On macOS, use a compiler repository containing [the qualified compiler revision](https://github.com/maralcbr/mil-hwx-compiler/commit/5521867af9ff25bfe4986a804f509ea70276e586), and run the model builder with Python and NumPy. It builds the compiler from that immutable Git tree in a fresh directory. The builder verifies the Core ML source model's digest before lowering it. Its CPU reference follows the original pooling-before-classifier graph. The chip programs apply the same affine classifier before global averaging, with fp16 rounding checked against the two full probability vectors.

```sh
python3 tools/bench-linux/mobilenet-v1/build_model.py /path/to/mil-hwx-compiler mobilenet-v1.tar.xz
```

On arm64 Linux with a C compiler, Make, Git and the libdrm development headers, build the runner with `release/bench.sh linux out ane-bench`. To qualify it directly, extract the data archive and run `out/ane-bench/bin/ane-bench model`. Bench-5 pins both inputs. The earlier sets retain their original file lists.

The runner opens each program once, checks alternating images, warms up with 50 zero images and times 1,000 sequential predictions. It checks the final timed result and alternating images again before printing a rate. It exits with status 3 on an unqualified Mac. A failed submission or probability check withholds the score. The M2 Max needs the [matching firmware completion fix](https://github.com/aurora-silicon/linux/pull/5194).
