// SPDX-License-Identifier: MIT
// Resident batch-one MobileNet for the two physical Macs qualified by this set.
#include <errno.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include "ane.h"
#include "ane_m2.h"

enum { image_count = 3 * 224 * 224, channels = 1024, sites = 49, classes = 1000 };
typedef _Float16 half;

struct stage {
    struct ane_nn *nn;
    half *in, *out;
};

struct model {
    int h14;
    struct stage net, pool, soft;
    half *dense;
    float refs[2][classes];
};

// Return 13 or 14 for a qualified model, 0 for another Mac, -1 on read errors.
static int target(void)
{
    char data[512];
    FILE *f = fopen("/proc/device-tree/compatible", "rb");
    if (!f) return -1;
    size_t len = fread(data, 1, sizeof(data), f);
    int complete = !ferror(f) && feof(f);
    fclose(f);
    if (!complete || !len) return -1;
    int j314s = 0, t6000 = 0, j416c = 0, t6021 = 0;
    for (size_t i = 0; i < len;) {
        const char *name = data + i;
        size_t n = strnlen(name, len-i);
        if (!n || n == len-i) return -1;
        j314s |= strcmp(name, "apple,j314s") == 0;
        t6000 |= strcmp(name, "apple,t6000") == 0;
        j416c |= strcmp(name, "apple,j416c") == 0;
        t6021 |= strcmp(name, "apple,t6021") == 0;
        i += n+1;
    }
    if (j314s && t6000) return 13;
    if (j416c && t6021) return 14;
    return 0;
}

static int open_stage(struct stage *s, const char *file, int explicit_ports,
                      size_t input_bytes, size_t output_bytes)
{
    const struct ane_m2_port_spec ports[] = {
        {"input", 0, 5, 4, 311296}, {"output", 1, 4, 5, 458752},
        {"scratch", 2, 64, 3, 2637824}
    };
    s->nn = explicit_ports ? ane_m2_init_ports(file, ports, 3, 0) : __ane_init(file, 0);
    if (!s->nn || __ane_src_size(s->nn, 0) != input_bytes ||
        __ane_dst_size(s->nn, 0) != output_bytes) return -1;
    s->in = calloc(1, input_bytes);
    s->out = calloc(1, output_bytes);
    return s->in && s->out ? 0 : -1;
}

static void close_stage(struct stage *s)
{
    if (s->nn) __ane_free(s->nn);
    free(s->out);
    free(s->in);
}

static int physical(struct stage *s, int h14)
{
    if (h14) {
        if (ane_m2_send(s->nn, s->in, 0) || ane_exec(s->nn)) return -1;
        return ane_m2_read(s->nn, s->out, 0);
    }
    __ane_send(s->nn, s->in, 0);
    if (ane_exec(s->nn)) return -1;
    __ane_read(s->nn, s->out, 0);
    return 0;
}

static int predict(struct model *m, half *image)
{
    if (m->h14) {
        if (__ane_tile_send(m->net.nn, image, 0) || ane_exec(m->net.nn) ||
            __ane_tile_read(m->net.nn, m->dense, 0)) return -1;
    } else {
        memcpy(m->net.in, image, image_count * sizeof(half));
        if (physical(&m->net, 0)) return -1;
    }
    // The reduction takes the 49 positions as input channels. Its 32x32
    // spatial tile holds the padded classifier lanes.
    for (unsigned y = 0; y < 7; y++)
        for (unsigned x = 0; x < 7; x++) {
            unsigned site = 7*y + x;
            for (unsigned c = 0; c < channels; c++)
                m->pool.in[site*channels+c] = m->h14 ? m->dense[c*sites+site]
                                                      : m->net.out[c*224+y*32+x];
        }
    if (physical(&m->pool, m->h14)) return -1;
    for (unsigned c = 0; c < classes; c++) m->soft.in[c*32] = m->pool.out[c];
    return physical(&m->soft, m->h14);
}

static int check_output(const struct model *m, unsigned which)
{
    double sq = 0, norm = 0;
    unsigned top = 0, expected = 0;
    for (unsigned i = 0; i < classes; i++) {
        double value = m->soft.out[i*32], reference = m->refs[which][i];
        if (!isfinite(value) || !isfinite(reference)) return -1;
        sq += (value-reference)*(value-reference);
        norm += reference*reference;
        if (value > m->soft.out[top*32]) top = i;
        if (reference > m->refs[which][expected]) expected = i;
    }
    if (norm == 0 || sqrt(sq/norm) >= 0.015 || top != expected ||
        expected != (which ? 305U : 354U)) return -1;
    return 0;
}

static int qualify(struct model *m, half *inputs[2])
{
    for (int n = 0; n < 16; n++) {
        unsigned which = (n+1)%2;
        if (predict(m, inputs[which]) || check_output(m, which)) return -1;
    }
    return 0;
}

static double now(void)
{
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t)) return NAN;
    return t.tv_sec + t.tv_nsec * 1e-9;
}

static int benchmark(struct model *m, half *inputs[2])
{
    for (unsigned i=0; i < image_count; i++) inputs[1][i] = (half)(((int)(i%257)-128)/128.0f);
    for (unsigned i=classes; i<channels; i++) m->soft.in[i*32] = -INFINITY;
    if (qualify(m, inputs)) return -1;
    for (int i=0; i<50; i++) if (predict(m, inputs[0])) return -1;
    double start = now();
    for (int i=0; i<1000; i++) if (predict(m, inputs[0])) return -1;
    double elapsed = now()-start;
    if (!(elapsed > 0) || !isfinite(elapsed) || check_output(m, 0) || qualify(m, inputs)) return -1;
    printf("device: ane\ninferences/s: %.6f\n", 1000/elapsed);
    return 0;
}

int main(int argc, char **argv)
{
    if (argc != 2) { fprintf(stderr, "usage: ane-bench MODEL_DIRECTORY\n"); return 2; }
    struct model m = {0};
    int chip = target();
    if (chip < 0) { fprintf(stderr, "cannot read compatible device tree\n"); return 1; }
    m.h14 = chip == 14;
    if (!chip) {
        fprintf(stderr, "unqualified Neural Engine target\n"); return 3;
    }
    if (chdir(argv[1])) { perror("model directory"); return 1; }
    FILE *f = fopen("probabilities.f32", "rb");
    if (!f) { perror("probabilities.f32"); return 1; }
    int valid = fread(m.refs, 1, sizeof(m.refs), f) == sizeof(m.refs) && fgetc(f) == EOF && !ferror(f);
    fclose(f);
    if (!valid || chdir(m.h14 ? "H14" : "H13")) return 1;
    half *inputs[] = {calloc(image_count, sizeof(half)), malloc(image_count * sizeof(half))};
    m.dense = malloc(channels * sites * sizeof(half));
    int success = m.dense && inputs[0] && inputs[1] &&
        !open_stage(&m.net, "network.anec", m.h14, 311296, 458752) &&
        !open_stage(&m.pool, "pool.anec", 0, 131072, 32768) &&
        !open_stage(&m.soft, "softmax.anec", 0, 65536, 65536) && !benchmark(&m, inputs);
    close_stage(&m.soft);
    close_stage(&m.pool);
    close_stage(&m.net);
    free(m.dense);
    free(inputs[1]);
    free(inputs[0]);
    if (!success) fprintf(stderr, "MobileNet submission or output validation failed\n");
    return success ? 0 : 1;
}
