# The 16 kHz half of Silero VAD 5 (MIT, https://github.com/snakers4/silero-vad, tag v5.1.2, src/silero_vad/data/silero_vad.onnx)
# as plain numbers for src/engine/vad.ts:  python vad-weights.py silero_vad.onnx ../assets/silero-vad.f16
import sys
import numpy as np, onnx
from onnx import numpy_helper as h
def consts(g, o):
    o.update({x.name: h.to_array(x) for x in g.initializer})
    for n in g.node:
        for a in n.attribute:
            if a.type == 4: o[n.output[0]] = h.to_array(a.t)
    return o
g = [a.g for n in onnx.load(sys.argv[1]).graph.node if n.op_type == "If" for a in n.attribute if a.name == "then_branch"][0]
i = {k.split("Inline_0__")[-1]: v for k, v in consts(g, {}).items()}
gates = lambda x: np.concatenate([np.split(x, 4)[k] for k in (0, 3, 1, 2)])  # in, forget, new, out -> in, out, forget, new
parts = [i["stft.forward_basis_buffer"]] + [i[f"encoder.{k}.reparam_conv.{w}"] for k in range(4) for w in ("weight", "bias")]
parts += [gates(i[f"decoder.rnn.{w}"]) for w in ("weight_ih", "weight_hh", "bias_ih", "bias_hh")] + [i["decoder.decoder.2.weight"], i["decoder.decoder.2.bias"]]
np.concatenate([p.astype("<f2").ravel() for p in parts]).tofile(sys.argv[2])
