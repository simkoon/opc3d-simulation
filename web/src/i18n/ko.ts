// 화면 문자열의 유일한 출처(D-19). 한국어 사전 하나만 둔다.
// 값이 필요한 문구는 (p) => string 함수로 둔다.
export const ko = {
  "app.title": "OPC 3D 리소그래피 시뮬레이션",
  "app.subtitle": "마스크에서 인쇄 패턴까지 브라우저에서 직접 계산합니다",
  "app.verified.badge": "검증됨",
  "app.verified.link": "검증 근거 보기",
  "app.verified.tooltip":
    "해석해와 OPC Studio 기준 데이터로 결상 계산을 자동 검증합니다. OPC Studio와는 기본 광학 조건에서만 비교합니다. 인쇄 컨투어의 위치는 해석해로 검증합니다.",
  "app.verified.new_tab": "(새 탭에서 열림)",
  // 화면 전환과 3D 장면
  "screen.group_aria": "화면",
  "screen.scene": "3D 장면",
  "screen.analysis": "2D 분석",
  "screen.scene_disabled": "이 브라우저에서는 3D 장면을 열 수 없습니다.",
  "scene.aria": "스캐너 3D 장면",
  "scene.stale": "이전 결과",
  "scene.loading": "3D 장면을 불러오는 중…",
  "scene.tier_low": "이 기기에서는 화질을 낮춰 그립니다. 계산 값은 같습니다.",
  "webgl.lost": "3D 그리기가 멈췄습니다. 다시 그리거나 2D 분석을 보세요.",
  "webgl.redraw": "다시 그리기",
  "scene.load_failed":
    "3D 장면을 불러오지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.",
  "scene.retry": "3D 장면 다시 불러오기",
  "scene.to_analysis": "2D 분석 보기",
  "part.list_aria": "장비 부품",
  "part.laser": "ArF 레이저",
  "part.illuminator": "조명계",
  "part.reticle": "레티클 스테이지",
  "part.lens": "투영 렌즈",
  "part.hood": "액침 후드",
  "part.stage": "웨이퍼 스테이지",
  "part.laser.desc": (p: { lambda: string }) =>
    `파장 ${p.lambda} nm의 빛을 냅니다. 고정된 값입니다.`,
  "part.illuminator.desc": "광원 모양을 정합니다. 누르면 조명 형태로 갑니다.",
  "part.reticle.desc": "마스크 패턴을 올립니다. 누르면 패턴 선택으로 갑니다.",
  "part.lens.desc": "회절광을 받아 웨이퍼에 상을 맺습니다. 누르면 NA로 갑니다.",
  "part.hood.desc": (p: { n: string }) =>
    `렌즈와 웨이퍼 사이를 물로 채웁니다. 굴절률 ${p.n}, 고정된 값입니다.`,
  "part.stage.desc": "웨이퍼를 올립니다. 누르면 디포커스로 갑니다.",

  "scene.summary": (p: {
    shape: string;
    preset: string;
    na: string;
    f: string;
  }) =>
    `빛은 ArF 레이저에서 조명계, 레티클, 투영 렌즈, 액침 후드를 지나 웨이퍼에 닿습니다. 조명 ${p.shape}, 패턴 ${p.preset}, NA ${p.na}, 디포커스 ${p.f} nm.`,
  "scene.moved_sr": (p: { name: string; scale: string }) =>
    `보는 곳: ${p.name}. ${p.scale}`,
  "scene.overview": "장비 전체",
  "scene.keys":
    "방향키로 돌리고 +와 −로 확대합니다. Home은 처음 시점, Esc는 장비 전체입니다.",
  // 시점
  "camera.group": "시점",
  "camera.left": "왼쪽으로 돌리기",
  "camera.right": "오른쪽으로 돌리기",
  "camera.zoom_in": "확대",
  "camera.zoom_out": "축소",
  "camera.reset": "처음 시점",
  "camera.top": "위에서 보기",
  "camera.wheel_hint": "Ctrl(⌘)을 누른 채 휠을 돌리면 확대합니다.",
  // 축척 사다리, 다음 축척 버튼, 축척 배지(D-31)
  "ladder.group_aria": "축척",
  "ladder.machine": "장비",
  "ladder.mask": "마스크 무늬",
  "ladder.wafer": "웨이퍼",
  "ladder.field": "노광 필드",
  "ladder.pattern": "인쇄 패턴",
  "dim.wafer": (p: { d: string }) => `웨이퍼 지름 ${p.d} mm`,
  "dim.field": (p: { w: string; h: string }) => `노광 필드 ${p.w} × ${p.h} mm`,
  "dim.reticle": (p: { d: string }) => `레티클 ${p.d} mm`,
  "dim.mask_bar": (p: { len: string }) => `레티클 위 ${p.len} nm`,
  "dim.thickness": (p: { t: string }) => `두께 ${p.t} nm (예시 값)`,
  "section.toggle": "단면",
  "section.sr": (p: { axis: string; v: string; n: string }) =>
    `${p.axis} = ${p.v} nm 선의 단면. 레지스트가 남는 구간 ${p.n}곳.`,
  "note.conceptual":
    "공개 자료에 바탕한 개념 모델이며 특정 장비의 설계가 아닙니다.",
  "note.beam": "193 nm 빛은 눈에 보이지 않아 보라색으로 그렸습니다.",
  "note.orientation":
    "상의 뒤집힘은 그리지 않아 마스크와 웨이퍼의 무늬가 같은 방향입니다.",
  "note.resist":
    "포지티브 레지스트입니다. 임계선보다 밝게 받은 곳이 없어집니다.",
  "note.wall": "측벽은 수직으로 그렸습니다. 깊이 방향은 계산하지 않습니다.",
  "note.isofocal":
    "이 조건에서 디포커스가 ±150 nm 안이면 확산 길이와 상관없이 컨투어 이동은 1 nm 미만이고 대비만 낮아집니다. 디포커스가 약 ±190 nm를 넘으면 대비가 뒤집혀 남는 쪽이 바뀝니다.",
  "note.orders":
    "선은 회절 차수의 중심 방향이고, 퓨필 면의 보라색 윤곽은 차수 자리에 맺힌 광원의 모양입니다. 점선은 렌즈가 받지 못하는 차수입니다.",
  "note.continuous":
    "반복되지 않는 패턴이라 렌즈 안에 이어진 스펙트럼을 그립니다.",
  "show.group": "웨이퍼 표시",
  "show.light": "빛의 세기",
  "show.resist": "레지스트",
  "next.mask": "마스크 무늬 확대",
  "next.wafer": "웨이퍼 보기",
  "next.field": "노광 필드로 확대",
  "next.pattern": "인쇄 패턴으로 확대",
  "scale.machine": "장비 · 단위 m",
  "scale.mask": "마스크 무늬 · 단위 nm (레티클 위)",
  "scale.wafer": "웨이퍼 · 단위 mm",
  "scale.field": "노광 필드 · 단위 mm",
  "scale.pattern": "인쇄 패턴 · 단위 nm (웨이퍼 기준)",
  "scale.note.machine": "마스크와 웨이퍼의 무늬는 실제보다 크게 그렸습니다.",
  "scale.note.mask": (p: { m: string }) =>
    `앞 화면과 축척이 다릅니다. 레티클 위의 치수는 웨이퍼의 ${p.m}배입니다.`,
  "scale.note.wafer": "앞 화면과 축척이 다릅니다. 노광 필드 배치는 예시입니다.",
  "scale.note.field":
    "앞 화면과 축척이 다릅니다. 무늬 자리 표시는 실제보다 큽니다.",
  "scale.note.pattern": (p: { w: string; h: string }) =>
    `앞 화면과 축척이 다릅니다. 가로 ${p.w} nm × 세로 ${p.h} nm를 보입니다.`,
  "webgl.unavailable":
    "이 브라우저에서는 WebGL을 쓸 수 없어 2D 분석으로 열었습니다. 그래픽 가속을 켜거나 다른 브라우저에서 열면 3D 장면을 볼 수 있습니다.",
  // 링크 공유
  "share.copy": "링크 복사",
  "share.copied": "복사했습니다",
  "share.copied_sr": "지금 화면의 링크를 복사했습니다.",
  "share.failed":
    "자동으로 복사하지 못했습니다. 아래 주소를 직접 복사해 주세요.",
  "share.url_aria": "지금 화면의 주소",
  "share.unavailable":
    "계산할 수 없는 값이 있어 링크를 만들지 않았습니다. 경고가 붙은 값을 고친 뒤 다시 눌러 주세요.",
  "link.unreadable":
    "링크를 읽을 수 없어 기본값으로 열었습니다. 주소가 중간에 잘리지 않았는지 확인해 주세요.",
  "link.newer":
    "더 새로운 버전에서 만든 링크라 기본값으로 열었습니다. 페이지를 새로고침한 뒤 다시 열어 주세요.",
  "link.invalid":
    "링크에 계산할 수 없는 값이 있습니다. 경고가 붙은 값을 고치거나 기본값으로 여세요.",
  "link.open_default": "기본값으로 열기",
  "link.ignored": "링크에 이 앱이 모르는 항목이 있어 빼고 열었습니다.",
  "notice.close": "알림 닫기",
  // 공정 단계 띠
  "rail.aria": "공정 단계",
  "rail.source": "광원",
  "rail.mask": "마스크",
  "rail.pupil": "퓨필",
  "rail.aerial": "Aerial image",
  "rail.wafer": "웨이퍼",
  "rail.source.disk": (p: { out: string }) => `원형 · σ ${p.out}`,
  "rail.source.ring": (p: { shape: string; in: string; out: string }) =>
    `${p.shape} · σ ${p.in}~${p.out}`,
  "rail.pupil.value": (p: { na: string; f: string }) =>
    `NA ${p.na} · 디포커스 ${p.f} nm`,
  "rail.mask.value": (p: { preset: string; dims: string }) =>
    `${p.preset} · ${p.dims}`,
  "rail.mask.pitch_cd": (p: { pitch: string; cd: string }) =>
    `피치 ${p.pitch}, CD ${p.cd}`,
  "rail.mask.cd": (p: { cd: string }) => `CD ${p.cd}`,
  "rail.mask.cd_gap": (p: { cd: string; gap: string }) =>
    `CD ${p.cd}, 팁 간격 ${p.gap}`,
  "rail.aerial.value": (p: { min: string; max: string }) =>
    `강도 ${p.min}~${p.max}`,
  "rail.wafer.value": (p: { s: string; d: string }) =>
    `확산 ${p.s} nm · 도즈 ${p.d}`,
  "rail.wafer.all_resist": "전면 남음",
  "rail.wafer.all_removed": "전면 제거",
  "panel.mask.title": "마스크 패턴",
  "panel.mask.subtitle": "웨이퍼 기준 치수(1x)",
  "panel.aerial.title": "Aerial image",
  "panel.aerial.subtitle": "부분 간섭 강도",
  "panel.cutline.title": "컷라인 강도",
  "threshold.label": "임계선",
  "threshold.explain": (p: { t: string; d: string; l: string }) =>
    `임계선 = 임계값 ${p.t} ÷ 도즈 ${p.d} = ${p.l}. 확산 뒤의 세기가 이 선을 넘는 곳의 레지스트가 없어집니다. 히트맵과 통계는 도즈로 바뀌지 않습니다.`,
  "plot.cutline_aria": (p: {
    axis: string;
    v: string;
    min: string;
    max: string;
    l: string;
  }) =>
    `컷라인 강도 그래프, ${p.axis} = ${p.v} nm. 최소 ${p.min}, 최대 ${p.max}, 임계선 ${p.l}. 좌우 방향키로 값을 읽을 수 있습니다.`,
  "cutline.group": "컷라인 방향",
  "cutline.horizontal": "가로선",
  "cutline.vertical": "세로선",
  "cutline.position": (p: { axis: string }) => `컷라인 위치 ${p.axis}`,
  "cutline.handle_aria": "컷라인 위치",
  "cutline.valuetext": (p: { axis: string; v: string }) =>
    `${p.axis} = ${p.v} nm`,
  "cutline.dragging": (p: { axis: string; v: string }) =>
    `컷라인 ${p.axis} = ${p.v} nm`,
  "readout.cutline_above": (p: { axis: string; v: string; i: string }) =>
    `${p.axis} ${p.v} nm · 강도 ${p.i} · 임계선 위`,
  "readout.cutline_below": (p: { axis: string; v: string; i: string }) =>
    `${p.axis} ${p.v} nm · 강도 ${p.i} · 임계선 아래`,
  "readout.cutline_resist_above": (p: {
    axis: string;
    v: string;
    i: string;
    j: string;
  }) => `${p.axis} ${p.v} nm · 강도 ${p.i} · 확산 뒤 ${p.j} · 임계선 위`,
  "readout.cutline_resist_below": (p: {
    axis: string;
    v: string;
    i: string;
    j: string;
  }) => `${p.axis} ${p.v} nm · 강도 ${p.i} · 확산 뒤 ${p.j} · 임계선 아래`,
  "graph.key": "흰 선 aerial image · 주황 선 확산 뒤 세기",
  "readout.cutline_placeholder":
    "그래프에 포인터를 올리거나 방향키로 값을 읽으세요",
  "axis.x": "x (nm)",
  "axis.y": "y (nm)",
  "scalebar.label": (p: { len: string }) => `${p.len} nm`,
  "legend.aerial.title": "강도",
  "legend.aerial.caption": (p: { max: string }) =>
    `색 범위는 0~${p.max}로 고정됩니다. 1.0 = clear field(마스크가 없을 때의 강도).`,
  // 색 범위를 넘는 강도(P-01). 범례와 그래프가 "이상"을 함께 쓴다.
  "legend.aerial.over": "이상",
  "legend.aerial.over_sr": (p: { max: string }) =>
    `강도 ${p.max} 이상은 모두 맨 위 색입니다.`,
  "legend.aerial.clear_tooltip":
    "마스크 없이 빛이 그대로 통과했을 때의 강도를 1.0으로 맞춘 값입니다.",
  "legend.mask.title": "투과율",
  "legend.mask.caption": "0 = 크롬(빛 차단), 1 = 투과",
  "readout.placeholder": "히트맵 위에 포인터를 올리거나 방향키로 값을 읽으세요",
  "plot.aerial_aria": (p: { w: string; h: string }) =>
    `Aerial image 히트맵, 가로 ${p.w} nm × 세로 ${p.h} nm. 방향키로 위치를 옮기며 값을 읽을 수 있습니다.`,
  "plot.mask_aria": (p: { w: string; h: string }) =>
    `마스크 패턴, 가로 ${p.w} nm × 세로 ${p.h} nm. 방향키로 위치를 옮기며 값을 읽을 수 있습니다.`,
  "readout.aerial": (p: { x: string; y: string; i: string }) =>
    `x ${p.x} nm · y ${p.y} nm · 강도 ${p.i}`,
  "readout.mask": (p: { x: string; y: string; t: string }) =>
    `x ${p.x} nm · y ${p.y} nm · 투과율 ${p.t}`,
  "readout.stale": "계산되지 않은 상태에서는 값을 읽을 수 없습니다",
  "view.group_aria": "표시 영역",
  "view.roi": "관심 영역",
  "view.full": "계산 타일 전체",
  "view.caption.roi": (p: { tx: string; ty: string; vx: string; vy: string }) =>
    `계산 타일 ${p.tx} × ${p.ty} nm · 표시 ${p.vx} × ${p.vy} nm`,
  "view.caption.full": (p: { tx: string; ty: string }) =>
    `계산 타일 ${p.tx} × ${p.ty} nm 전체 표시`,
  "view.boundary.window": "점선 = 계산 윈도 경계",
  "view.caption.verified": (p: { half: string }) =>
    `가운데 ±${p.half}\u00a0nm까지만 검증했습니다.`,
  "contour.key": "점선 타깃 레이아웃 · 주황 실선 인쇄 컨투어",
  "contour.empty_heading": "이 조건에서는 인쇄되는 모양이 없습니다",
  "contour.no_contrast":
    "상의 명암이 너무 약해 어느 도즈 눈금에서도 무늬가 생기지 않습니다. 피치를 늘리거나 조명을 바꿔 보세요.",
  "contour.all_resist": (p: { d: string }) =>
    `레지스트가 전면에 남습니다. 도즈를 ${p.d} 이상으로 올리면 열립니다.`,
  "contour.all_resist.out": (p: { min: string; max: string }) =>
    `레지스트가 전면에 남습니다. 도즈 범위(${p.min}~${p.max}) 안에서는 열리지 않습니다. 확산 길이를 줄여 보세요.`,
  "contour.all_removed": (p: { d: string }) =>
    `레지스트가 전면에서 없어집니다. 도즈를 ${p.d} 이하로 내리면 남습니다.`,
  "contour.all_removed.out": (p: { min: string; max: string }) =>
    `레지스트가 전면에서 없어집니다. 도즈 범위(${p.min}~${p.max}) 안에서는 남지 않습니다. 확산 길이를 줄여 보세요.`,
  "view.boundary.periodic": "점선 = 주기 경계(바깥은 같은 패턴이 반복됩니다)",
  "view.minimap_aria": "계산 타일 안에서 지금 표시 중인 영역",
  "preset.group": "패턴 선택",
  "preset.dense_ls.name": "밀집 라인/스페이스",
  "preset.dense_ls.desc": "일정한 피치로 반복되는 라인",
  "preset.dense_ls.anchor": "중앙 라인의 중심",
  "preset.iso_line.name": "고립 라인",
  "preset.iso_line.desc": "주변에 다른 패턴이 없는 라인 하나",
  "preset.iso_line.anchor": "라인의 중심",
  "preset.line_end.name": "라인 엔드",
  "preset.line_end.desc": "마주 보는 두 라인의 끝",
  "preset.line_end.anchor": "두 라인 끝 사이 간격의 중점",
  "preset.contact_array.name": "콘택 어레이",
  "preset.contact_array.desc": "정사각 구멍이 격자로 늘어선 배열",
  "preset.contact_array.anchor": "중앙 구멍의 중심",
  "preset.l_shape.name": "L/T 형상",
  "preset.l_shape.desc": "모서리가 꺾인 비대칭 패턴",
  "preset.l_shape.anchor": "안쪽 모서리",
  "tone.label": "마스크 톤",
  "tone.bright_field": "밝은 바탕 · 크롬 패턴",
  "tone.dark_field": "어두운 바탕 · 뚫린 구멍",
  "fixed.title": "이 패턴의 고정 치수",
  "fixed.line_extent": "라인은 계산 타일 끝까지 이어집니다",
  // 고정 치수의 숫자와 단위는 줄 바꿈 없는 공백으로 붙인다. 좁은 칸에서 단위만 다음 줄로 가지 않는다.
  "fixed.line_end.length": (p: { len: string }) => `라인 길이 ${p.len}\u00a0nm`,
  "fixed.contact.shape": "구멍은 정사각형이고 가로·세로 피치가 같습니다",
  "fixed.l_shape.arms": (p: { v: string; h: string }) =>
    `세로 팔 ${p.v}\u00a0nm · 가로 팔 ${p.h}\u00a0nm`,
  "conditions.title": "광학 조건",
  "conditions.fixed_note":
    '마지막으로 계산한 조건입니다. 파장과 굴절률은 고정이고, 조명, NA, 디포커스, 도즈는 "광학"에서 바꿀 수 있습니다.',
  "conditions.lambda": "파장 λ",
  "conditions.n": "액침 굴절률 n",
  "conditions.n.value": (p: { n: string }) => `${p.n} (고정)`,
  "conditions.na": "개구수 NA",
  "conditions.na.value": (p: { na: string }) => p.na,
  "conditions.illum": "조명",
  "conditions.illum.value": (p: { sin: string; sout: string }) =>
    `환형(annular) · σ_in ${p.sin} / σ_out ${p.sout}`,
  "conditions.illum.value.conventional": (p: { sout: string }) =>
    `원형(conventional) · σ ${p.sout}`,
  "conditions.illum.value.poles": (p: {
    shape: string;
    sin: string;
    sout: string;
    angle: string;
  }) => `${p.shape} · σ_in ${p.sin} / σ_out ${p.sout} · 열림각 ${p.angle}°`,
  "conditions.defocus": "디포커스",
  "conditions.dose": "도즈",
  "conditions.threshold": "레지스트 임계값",
  "conditions.threshold.value": (p: { t: string }) =>
    `${p.t} (기본 조건의 밀집 선 120/60이 도즈 1.0에서 60\u00a0nm로 찍히게 맞춘 값. 실제 레지스트를 재서 맞춘 값은 아닙니다)`,
  "conditions.diffusion": "확산 길이",
  "conditions.diffusion.value": (p: { s: string }) =>
    `${p.s}\u00a0nm (가우시안 표준편차)`,
  "conditions.thickness": "레지스트 두께",
  "conditions.thickness.value": (p: { t: string }) =>
    `${p.t}\u00a0nm (예시 값. 그림에만 씁니다)`,
  "conditions.mag": "배율",
  "conditions.mag.value": (p: { m: string }) =>
    `${p.m}x 축소 — 화면의 모든 치수는 웨이퍼 기준입니다`,
  "conditions.mask_type": "마스크 종류",
  "conditions.mask_type.value": "바이너리 · 얇은 마스크 · 톤은 패턴마다 고정",
  "conditions.coords": "좌표",
  "conditions.coords.value": "원점 = 타일 중심, +y = 위쪽",
  "conditions.cutoff": "해상 한계 피치",
  "conditions.cutoff.value": (p: { p: string }) => `${p.p} nm`,
  "conditions.cutoff.value_xy": (p: { x: string; y: string }) =>
    `가로 ${p.x} nm · 세로 ${p.y} nm`,
  "conditions.cutoff.hint":
    "이보다 작은 피치는 1차 회절광이 렌즈에 들어오지 못해 패턴이 사라집니다.",
  "compute.title": "계산 정보",
  "compute.pixel": "픽셀 크기",
  "compute.pixel.value": (p: { p: string; d: string }) =>
    `계산 ${p.p} nm · 표시 ${p.d} nm`,
  "compute.grid": "계산 그리드",
  "compute.grid.value": (p: { nx: string; ny: string }) => `${p.nx} × ${p.ny}`,
  "compute.tile": "물리 타일",
  "compute.tile.value": (p: { tx: string; ty: string }) =>
    `${p.tx} × ${p.ty} nm`,
  "compute.tile.isolated":
    "고립 패턴은 옆 타일이 간섭하지 않게 따로 풉니다. 그리드와 타일은 결과 영상의 것입니다.",
  "compute.sources": "Abbe 광원점",
  "compute.sources.value": (p: { n: string }) => `${p.n}개`,
  "compute.none": "—",
  "stats.min": "최소 강도",
  "stats.max": "최대 강도",
  "stats.center": "패턴 중심 강도",
  "stats.scope": "계산 타일 전체 기준",
  "stats.anchor": (p: { anchor: string }) => `기준점(+): ${p.anchor}`,
  "stats.stale": "마지막 유효 결과",
  "stats.preview": "미리보기 값",
  "stats.over": (p: { max: string }) =>
    `색 범위의 끝(${p.max})을 넘는 곳은 맨 위 색으로 보입니다.`,
  "status.loading_engine": "계산 엔진을 불러오는 중…",
  "status.computing": "계산 중…",
  "status.preview": "미리보기",
  "status.final": "최종 결과",
  "status.done_sr": "계산이 끝났습니다",
  "status.not_computed": "계산되지 않음",
  "status.not_computed_more": (p: { n: string }) => `외 ${p.n}건`,
  "status.not_computed_sr": (p: { reason: string }) =>
    `계산되지 않았습니다. ${p.reason}`,
  "empty.heading": "이 조건에서는 결과를 계산할 수 없습니다",
  "empty.body": (p: { reason: string }) => p.reason,
  "empty.initial": "첫 계산을 기다리는 중입니다.",
  "engine.failed.heading": "계산 엔진을 시작하지 못했습니다",
  "engine.failed.body":
    "이 브라우저에서 WebAssembly 계산 엔진을 불러오지 못했습니다. 페이지를 새로고침해도 같으면 최신 Chrome, Edge, Firefox, Safari에서 열어 주세요.",
  "engine.failed.retry": "계산 엔진 다시 불러오기",
  "engine.failed.details": "기술 정보",
  "engine.crashed.heading": "계산 중 오류가 발생했습니다",
  "engine.crashed.body":
    "계산 엔진이 멈췄습니다. 다시 불러오거나 값을 바꿔 보세요.",
  "error.cd_not_less_than_pitch": (p: { cd_nm: string; pitch_nm: string }) =>
    `CD ${p.cd_nm} nm, 피치 ${p.pitch_nm} nm: CD는 피치보다 작아야 합니다. CD를 줄이거나 피치를 늘리세요.`,
  "error.out_of_range": (p: {
    field: string;
    value: string;
    min: string;
    max: string;
    /** " nm" 또는 빈 글자 */
    unit: string;
  }) =>
    `${p.field} ${p.value}${p.unit}: 허용 범위(${p.min}~${p.max}${p.unit}) 밖입니다. 범위 안의 값으로 바꾸세요.`,
  "error.not_finite": (p: { field: string }) =>
    `${p.field}: 숫자를 입력해 주세요.`,
  "error.sigma_in_not_less_than_sigma_out": (p: {
    in: string;
    out: string;
    min: string;
  }) =>
    `안쪽 시그마 ${p.in}, 바깥쪽 시그마 ${p.out}: 안쪽이 바깥쪽보다 ${p.min} 이상 작아야 합니다. 안쪽을 줄이거나 바깥쪽을 늘리세요.`,
  "error.pixel_too_coarse": (p: { pixel_nm: string; max_pixel_nm: string }) =>
    `계산 픽셀 ${p.pixel_nm} nm: λ/(4·NA) = ${p.max_pixel_nm} nm 이하여야 합니다. 그리드를 더 촘촘하게 잡아야 합니다.`,
  "error.isolated_tile_too_small": (p: {
    tile_nm: string;
    min_tile_nm: string;
  }) =>
    `고립 패턴의 계산 타일 ${p.tile_nm} nm: 최소 ${p.min_tile_nm} nm 이상이어야 합니다. 타일을 키워야 합니다.`,
  "error.grid_too_large": (p: { n: string; max_n: string }) =>
    `계산 그리드 ${p.n}: 최대 ${p.max_n}까지 허용됩니다. 타일을 줄이거나 픽셀을 키워야 합니다.`,
  "error.overlapping_features":
    "겹치는 도형이 있어 계산하지 않았습니다. 도형이 서로 겹치지 않게 정의해야 합니다.",
  "error.unknown": (p: { code: string }) =>
    `알 수 없는 오류로 계산하지 않았습니다. 값을 바꿔 다시 계산하고, 계속되면 페이지를 새로 고치세요. (코드: ${p.code})`,
  "controls.title": "치수",
  "controls.reset": "치수를 기본값으로 되돌리기",
  "field.pitch": "피치",
  "field.cd": "CD",
  "field.gap": "팁 간격",
  "field.na": "NA",
  "field.sigma": "시그마",
  "field.sigma_out": "바깥쪽 시그마",
  "field.sigma_in": "안쪽 시그마",
  "field.pole_angle": "극 열림각",
  "field.defocus": "디포커스",
  "field.dose": "도즈",
  "field.diffusion": "확산 길이",
  "dose.hint": "도즈는 임계선과 인쇄 컨투어를 옮깁니다.",
  "resist.title": "레지스트",
  "resist.reset": "레지스트를 기본값으로 되돌리기",
  "illum.group": "조명 형태",
  "illum.conventional": "원형",
  "illum.conventional.desc": "렌즈 가운데를 채운 광원 (conventional)",
  "illum.annular": "환형",
  "illum.annular.desc": "가운데를 비운 고리 모양 광원 (annular)",
  "illum.dipole": "다이폴",
  "illum.dipole.desc": "마주 보는 두 극에서 비추는 광원 (dipole)",
  "illum.quadrupole": "쿼드러폴",
  "illum.quadrupole.desc": "네 극에서 비추는 광원 (quadrupole)",
  "orient.group": "극 방향",
  "orient.dipole_x": "X (좌우)",
  "orient.dipole_y": "Y (상하)",
  "orient.cquad": "십자 (C-quad)",
  "orient.quasar": "대각 (Quasar)",
  "shape.conventional": "원형",
  "shape.annular": "환형",
  "shape.dipole_x": "다이폴 X",
  "shape.dipole_y": "다이폴 Y",
  "shape.cquad": "쿼드러폴 십자",
  "shape.quasar": "쿼드러폴 대각",
  "optics.title": "광학",
  "optics.reset": "광학을 기본값으로 되돌리기",
  "control.unit": "nm",
  "control.range": (p: { min: string; max: string }) =>
    `허용 범위 ${p.min}~${p.max} nm`,
  "control.slider_aria": (p: { field: string }) =>
    `${p.field} 슬라이더, 단위 nm`,
  "control.input_aria": (p: { field: string }) =>
    `${p.field} 숫자 입력, 단위 nm`,
  "control.range_plain": (p: { min: string; max: string }) =>
    `허용 범위 ${p.min}~${p.max}`,
  "control.slider_aria_plain": (p: { field: string }) => `${p.field} 슬라이더`,
  "control.input_aria_plain": (p: { field: string }) => `${p.field} 숫자 입력`,
  "control.unit_deg": "°",
  "control.range_deg": (p: { min: string; max: string }) =>
    `허용 범위 ${p.min}~${p.max}°`,
  "control.slider_aria_deg": (p: { field: string }) =>
    `${p.field} 슬라이더, 단위 도`,
  "control.input_aria_deg": (p: { field: string }) =>
    `${p.field} 숫자 입력, 단위 도`,
  "panel.pupil.title": "퓨필",
  "panel.pupil.subtitle": "광원과 회절 차수",
  "panel.pupil.subtitle_continuous": "광원과 회절 스펙트럼",
  "pupil.constants": (p: { lambda: string; n: string }) =>
    `λ ${p.lambda} nm · n ${p.n} (고정)`,
  "pupil.aria": (p: { shape: string; na: string }) =>
    `퓨필 뷰. 조명 ${p.shape}, NA ${p.na}.`,
  "pupil.na": (p: { na: string }) => `NA ${p.na}`,
  "pupil.order.zero": "0차",
  "pupil.order.plus": (p: { m: number }) => `+${p.m}차`,
  "pupil.order.minus": (p: { m: number }) => `−${p.m}차`,
  "pupil.order_pass": (p: { order: string; percent: string }) =>
    `${p.order} ${p.percent} 통과`,
  "pupil.group.line": (p: { m: number }) => `±${p.m}차`,
  // 콘택의 묶음. 0인 방향에는 ±를 붙이지 않는다.
  "pupil.group.grid": (p: { m: number; n: number }) =>
    `(${p.m ? `±${p.m}` : 0}, ${p.n ? `±${p.n}` : 0})차`,
  "pupil.percent_under": "0.1% 미만",
  "pupil.percent_over": "99.9% 초과",
  "pupil.only_zero":
    "0차만 렌즈를 통과합니다. 간섭할 빛이 없어 상에 명암이 생기지 않습니다.",
  "pupil.caption":
    "원은 렌즈가 받는 범위(NA)입니다. 원 안에 채워진 부분만 상을 만듭니다.",
  "pupil.caption_undrawn":
    "원은 렌즈가 받는 범위(NA)입니다. 점이 원 밖인 차수도 비스듬한 조명을 받으면 일부가 렌즈에 들어올 수 있습니다.",
  "pupil.background": "바탕을 지난 빛",
  "pupil.continuous":
    "반복되지 않는 패턴이라 회절광이 차수로 나뉘지 않고 이어집니다.",
  "pupil.caption_continuous":
    "밝을수록 그 방향의 빛이 셉니다. 원 밖의 빛도 비스듬한 조명을 받으면 일부가 렌즈에 들어옵니다.",
} as const;
