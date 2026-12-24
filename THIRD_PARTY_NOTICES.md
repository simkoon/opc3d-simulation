# Third-party notices

## OpenILT SOCS kernels

`tests/golden/kernels/focus_n24.bin` holds the first 24 kernels and their scales of the
193 nm ArF immersion SOCS "focus" kernel bank of OpenILT. The file is a derivative of the
original data: the values are copied unchanged and only the byte layout is converted
(see `tests/golden/kernels/focus_n24.json` and `tools/golden/export_kernels.py`).

- Source: https://github.com/OpenOPC/OpenILT
- Pinned commit: `dabb97c6ca3dfd159362e48273c436444c77353b`
- Original files: `kernel/kernels/focus.pt` and `kernel/scales/focus.pt`, as re-serialized
  by the OPC Studio package (`focus.pt`, `scales_focus.pt`). The SHA256 of those files is
  recorded in `tests/golden/kernels/focus_n24.json`.
- Conversion: the tensors were read with `torch.load(..., weights_only=True)` and written in
  the `LKB1` layout (little-endian: magic, `n`, `h`, `w`, float32 scales, float32 real and
  imaginary parts).
- Use here: test data only. The kernels are not part of the application bundle that is
  published on the web.

OpenILT is distributed under the MIT License:

```
MIT License

Copyright (c) 2023 Stanley Zheng

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
