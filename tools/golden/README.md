# 골든 데이터 생성

`tests/golden/`의 골든 데이터를 만드는 스크립트다. 골든 데이터는 OPC Studio의 SOCS 광학 모델 `aerial()`이 낸 aerial image이고, `litho-core`의 SOCS 커널 경로(`socs_aerial`)가 같은 수를 내는지 `cargo test`가 확인한다.

CI는 이 스크립트를 돌리지 않는다. 커밋된 `tests/golden/`의 파일만 읽는다. 스크립트는 골든 데이터를 다시 만들거나, 커밋된 파일이 아직 생성기와 같은지 확인할 때만 쓴다.

## 다시 만들기

필요한 것은 OPC Studio가 editable 모드로 설치된 파이썬 환경이다(`torch`, `numpy` 포함). 스크립트는 아무것도 설치하지 않고 OPC Studio 저장소에도 쓰지 않는다. 파이썬 실행 파일의 위치는 환경변수 `OPC_STUDIO_PYTHON`으로 받는다. 기본값은 없다.

```sh
# 커널 뱅크 변환 (tests/golden/kernels/focus_n24.{bin,json})
"$OPC_STUDIO_PYTHON" -I -B tools/golden/export_kernels.py
# 픽스처 7종과 매니페스트 (tests/golden/*.f32, manifest.json)
"$OPC_STUDIO_PYTHON" -I -B tools/golden/make_fixtures.py
```

`--check`를 붙이면 파일을 쓰지 않고 다시 계산해 커밋된 파일과 비교하고, 다르면 종료 코드 1로 끝난다. 커널 뱅크는 바이트가 같아야 하고 픽스처는 최대 절대 차가 `1e-7 × peak` 이하여야 한다.

```sh
"$OPC_STUDIO_PYTHON" -I -B tools/golden/export_kernels.py --check
"$OPC_STUDIO_PYTHON" -I -B tools/golden/make_fixtures.py --check
```

`export_kernels.py`는 `.pt` 파일을 `torch.load(..., weights_only=True)`로만 읽고, 읽기 전에 파일의 SHA256을 OPC Studio가 함께 두는 `PROVENANCE.md`의 값과 비교한다. 다르면 아무것도 쓰지 않고 중단한다.

## 픽스처

모두 손으로 그린 합성 패턴이다. ICCAD-13 레이아웃이 아니다(D-16). 픽셀 정수 에지의 이진 마스크이고, 도형은 `tests/golden/manifest.json`에 반열린 구간 `[x0, x1) × [y0, y1)`의 픽셀 좌표로 적혀 있다. 배열은 `[행 = y][열 = x]`다.

| 이름 | 배경 | 내용 |
|------|------|------|
| `dense_ls` | 밝음 | 세로 크롬 라인 9개, CD 60 nm, 피치 120 nm |
| `iso_line` | 밝음 | 세로 라인 하나, CD 60 nm |
| `line_end` | 밝음 | 일직선 위의 두 라인, 팁 간격 100 nm |
| `contact_array` | 어두움 | 60 nm 정사각 구멍 4 × 4, 피치 120 nm |
| `l_shape` | 밝음 | 세로 팔 60 × 500 nm와 가로 팔의 L |
| `l_shape_asym` | 밝음 | 중심에서 치우친 L(세로 팔 600 nm, 가로 팔 360 nm). 행 뒤집기와 전치를 구별하는 용도 |
| `line_end_offcentre` | 밝음 | 중심에서 치우친 단일 라인 엔드. 같은 용도 |

## 조건

모든 픽스처에 공통이다.

| 항목 | 값 |
|------|----|
| 마스크 | 256 × 256 px |
| 픽셀(라벨) | 4 nm, 마스크 1024 nm |
| guard | 64 px(패딩된 크기 384) |
| 커널 | `focus` 뱅크의 앞 24개 |
| dose | 1.0 |
| 정규화 | 없음(clear field는 약 0.9515) |
| 형식 | 256 × 256 float32, 리틀엔디언, 행 우선 |

## 이 골든이 검증하는 것과 검증하지 않는 것

**검증하는 것:** 인덱스 공간의 규약이다. FFT 부호, 정규화, 축과 행 순서, 래스터화, 커널 배치가 OPC Studio와 같은지 확인한다. 커널은 주파수 인덱스에 놓이고 결과는 패딩된 크기와 마스크의 픽셀 패턴에만 의존하기 때문이다.

**검증하지 않는 것:** nm 스케일이다. 주파수 `f = m/L`, 차단 피치, 간섭 주기가 맞는지는 이 데이터로 알 수 없다. 매니페스트의 `px_nm` 4는 이 저장소가 붙인 라벨이고 OPC Studio의 메타데이터는 픽셀을 1 nm라고 적는다. 어느 쪽 값도 계산에 들어가지 않는다. nm 스케일은 해석해 테스트(`crates/litho-core/tests/analytic.rs`의 cutoff와 two_beam)가 맡는다.

해석해와 OPC Studio가 어긋나면 해석해가 우선한다(D-17). 이 골든 데이터에 맞추려고 해석해의 허용오차를 넓히지 않는다.

## 출처와 고지

커널 데이터의 출처와 라이선스는 저장소 루트의 `THIRD_PARTY_NOTICES.md`에 있다. 커널은 테스트 데이터로만 이 저장소에 있고 배포되는 앱 번들에는 들어가지 않는다.
