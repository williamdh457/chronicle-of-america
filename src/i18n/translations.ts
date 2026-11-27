import type {
  AtlasLensId,
  BilingualText,
  CameraPresetId,
  DirectorMode,
  EconomicRole,
  Lang,
  MapId,
  WeatherOverride,
} from '../core/contracts';

/**
 * Resolves a BilingualText record into the active display language with graceful fallback.
 */
export function t(text: BilingualText | undefined | null, lang: Lang): string {
  if (!text) return '';
  return lang === 'zh' ? text.zh || text.en : text.en || text.zh;
}

/**
 * Museum-grade bilingual UI dictionary (Smithsonian English & Idiomatic Chinese).
 */
export const UI_STRINGS = {
  appTitle: { zh: '活体美利坚', en: 'Chronicle of America' },
  appSubtitle: { zh: '1776–2026 双尺度立体历史沙盘', en: '1776–2026 Living 3D Historical Atlas' },
  grandAtlas: { zh: '美国全景沙盘', en: 'Grand Atlas' },
  returnToAtlas: { zh: '返回美国全景沙盘', en: 'Return to Grand Atlas' },
  enterDiorama: { zh: '潜入 3D 微缩城景', en: 'Enter 3D Diorama' },
  cinemaClean: { zh: '纯净电影模式', en: 'Cinema Clean' },
  exitCinemaClean: { zh: '退出纯净模式 (H)', en: 'Show Museum HUD (H)' },
  soundOn: { zh: '环境音景已开', en: 'Soundscape On' },
  soundMuted: { zh: '已静音', en: 'Muted' },
  studioDrawer: { zh: '气候与摄影棚', en: 'Atmosphere Studio' },
  almanacDrawer: { zh: '美国历史年鉴', en: 'Historical Almanac' },
  splitCompare: { zh: '新旧年代分屏', en: 'Era Split-Compare' },
  exitSplitCompare: { zh: '退出分屏对比', en: 'Exit Split-Compare' },
  splitBefore: { zh: '对比左侧年代', en: 'Left Era' },
  splitAfter: { zh: '对比右侧年代', en: 'Right Era' },
  splitDragHint: { zh: '左右拖动黄铜分割帘', en: 'Drag brass curtain to compare' },

  // Director & playback controls
  play: { zh: '播放演进', en: 'Play Chronicle' },
  pause: { zh: '暂停', en: 'Pause' },
  speed: { zh: '倍速', en: 'Speed' },
  actPrefix: { zh: '幕', en: 'Act' },
  oneDayOneEra: { zh: '一日一时代 · 重建蜕变', en: 'One Day = One Era · Rebuilding' },
  flyingAlongArtery: { zh: '沿历史动脉跨洲飞跃', en: 'Artery Flight In Progress' },

  // Odometer real-data pulse
  pulsePopulation: { zh: '全美人口', en: 'U.S. Pop' },
  pulseStates: { zh: '联邦州数', en: 'States' },
  pulseUrban: { zh: '城镇化率', en: 'Urban' },
  pulseRail: { zh: '铁路里程', en: 'Rail' },
  pulseInterstate: { zh: '州际公路', en: 'Interstate' },
  statesUnit: { zh: '州', en: 'States' },

  // Atlas 9-Lens bar & search
  lensesTitle: { zh: '历史热力透镜', en: 'Historical Lenses' },
  searchCityPlaceholder: { zh: '搜索 34 座美国历史名城…', en: 'Search 34 historic U.S. cities…' },
  noCityResults: { zh: '未找到匹配城市', en: 'No matching cities' },
  meanPopCenter: { zh: '美国人口重心点', en: 'U.S. Mean Center of Population' },
  flagshipBadge: { zh: '3D 旗舰微缩', en: '3D Flagship' },
  yearScrubHint: { zh: '拖动年份或悬浮图表实时演化 3D 沙盘', en: 'Scrub timeline or hover charts to morph 3D relief' },

  // Almanac drawer tabs & charts
  tabCharts: { zh: '统计曲线', en: 'Historical Charts' },
  tabCity: { zh: '城市档案', en: 'City Dossier' },
  tabChronicle: { zh: '编年与史料', en: 'Chronicle & Sources' },
  chartSyncHint: { zh: '鼠标悬浮或点击任意年份，3D 美国沙盘实时联动', en: 'Hover or click any year to scrub the live 3D US Relief' },
  chartPopUrbanTitle: { zh: '全美总人口与城镇化演进 (1776–2026)', en: 'National Population & Urbanization (1776–2026)' },
  chartTransportTitle: { zh: '国家动脉：铁路与州际公路里程 (英里)', en: 'National Arteries: Rail vs. Interstate Miles' },
  chartSectorsTitle: { zh: '经济结构跃迁：农业 · 工业 · 服务与科技 (%)', en: 'Economic Structure: Agri · Industry · Services (%)' },
  chartEnergyTitle: { zh: '250 年能源结构转型 (%)', en: '250-Year Energy Transition Mix (%)' },

  // Chart series names
  seriesPopulation: { zh: '人口 (百万)', en: 'Population (M)' },
  seriesUrbanPct: { zh: '城镇化 (%)', en: 'Urban (%)' },
  seriesRailMiles: { zh: '铁路里程', en: 'Railroads' },
  seriesInterstateMiles: { zh: '州际公路', en: 'Interstates' },
  seriesAgri: { zh: '农业', en: 'Agriculture' },
  seriesIndustry: { zh: '工业制造', en: 'Industry' },
  seriesServices: { zh: '服务与科技', en: 'Services & Tech' },
  seriesWood: { zh: '木材生物质', en: 'Wood' },
  seriesCoal: { zh: '煤炭', en: 'Coal' },
  seriesOilGas: { zh: '石油与天然气', en: 'Oil & Gas' },
  seriesHydroNuclear: { zh: '水电与核能', en: 'Hydro & Nuclear' },
  seriesRenewables: { zh: '风电与光伏', en: 'Wind & Solar' },

  // City dossier
  selectCityPrompt: { zh: '点击 3D 美国沙盘上的任意城市光柱，查看 1790–2025 真实普查档案', en: 'Click any glowing city spire on the 3D US Relief to inspect its 1790–2025 Census dossier' },
  cityFounded: { zh: '建城 / 入史', en: 'Founded' },
  cityCurrentPop: { zh: '当前年份人口', en: 'Population at Year' },
  cityUsShare: { zh: '占全美比例', en: 'Share of U.S.' },
  cityRoleAtYear: { zh: '时代产业定位', en: 'Era Economic Role' },
  cityCensusCurve: { zh: '1790–2025 美国人口普查曲线', en: '1790–2025 U.S. Census Population Curve' },
  cityMilestones: { zh: '城市历史里程碑', en: 'Historical Milestones' },
  cityPeakPop: { zh: '普查峰值', en: 'Census Peak' },
  primarySource: { zh: '数据来源', en: 'Primary Source' },

  // Chronicle & bibliography
  turningPointsTitle: { zh: '1776–2026 十八大历史转折点', en: '18 Turning Points (1776–2026)' },
  bibliographyTitle: { zh: '权威联邦史料与地理数据源', en: 'Traceable Federal Sources & GIS Citations' },
  jumpToMoment: { zh: '定位此刻', en: 'Jump to Year' },

  // Hotspots & Inspector
  hotspotsToggle: { zh: '历史锚点标注', en: 'Story Hotspots' },
  cityLabelsToggle: { zh: '城市地名标签', en: 'City Labels' },
  lookCloserLabel: { zh: '细看工艺', en: 'Look Closer' },
  compareThisEra: { zh: '与此年代分屏对比', en: 'Compare in Split View' },
  permanentAnchor: { zh: '永恒锚点', en: 'Permanent Anchor' },
  close: { zh: '关闭', en: 'Close' },

  // Atmosphere & Tilt-Shift Studio Drawer
  studioSunHeading: { zh: '太阳高度角与昼夜', en: 'Sun Elevation & Time of Day' },
  studioAutoSun: { zh: '跟随时代自动光影', en: 'Auto Era Lighting' },
  studioWeatherHeading: { zh: '天气与庆典氛围', en: 'Weather & Atmosphere' },
  studioOpticsHeading: { zh: '移轴微缩镜头与泛光', en: 'Tilt-Shift Optics & Bloom' },
  studioFocusPlane: { zh: '移轴焦平面位置', en: 'Focal Plane Y' },
  studioBokehBlur: { zh: '微缩散景虚化', en: 'Tilt-Shift Bokeh' },
  studioBloom: { zh: '选择性 HDR 泛光', en: 'Selective HDR Bloom' },
  studioStageHeading: { zh: '微缩展台形态', en: 'Diorama Presentation' },
  stageHorizon: { zh: '无边暗夜电影舞台', en: 'Horizon Cinema' },
  stagePlinth: { zh: '胡桃木剖面博物展台', en: 'Walnut Museum Plinth' },
  studioReset: { zh: '重置默认摄影棚', en: 'Reset Studio' },

  // Minimap & Camera Presets
  minimapTitle: { zh: '大陆定位 · 点击飞跃', en: 'Continental Orientation · Click to Fly' },
  cameraAngles: { zh: '机位视角', en: 'Camera' },
  shortcutsHint: {
    zh: '快捷键：Space 播放 · 1–5 切图 · L 透镜 · I 年鉴 · P 摄影棚 · B 分屏 · M 静音 · H 纯净',
    en: 'Keys: Space Play · 1–5 Maps · L Lens · I Almanac · P Studio · B Compare · M Mute · H Clean',
  },
} as const;

export type UIStringsKey = keyof typeof UI_STRINGS;

export function uiText(key: UIStringsKey, lang: Lang): string {
  return t(UI_STRINGS[key], lang);
}

export const MAP_SHORT_LABELS: Record<MapId, BilingualText> = {
  atlas: { zh: '全景沙盘', en: 'Grand Atlas' },
  nyc: { zh: '纽约港', en: 'New York' },
  dc: { zh: '华盛顿', en: 'Washington' },
  western: { zh: '西部通道', en: 'Western Crossing' },
  canaveral: { zh: '航天海岸', en: 'Cape Canaveral' },
};

export const DIRECTOR_MODE_LABELS: Record<DirectorMode, BilingualText> = {
  saga: { zh: '编年史诗', en: 'Saga Film' },
  single_city: { zh: '单城演进', en: 'City Arc' },
  explorer: { zh: '自由探索', en: 'Explorer' },
};

export const CAMERA_PRESET_LABELS: Record<CameraPresetId, BilingualText> = {
  overview: { zh: '移轴全景', en: 'Overview' },
  anchor: { zh: '锚点特写', en: 'Anchor' },
  street: { zh: '低空街景', en: 'Street' },
  landmark: { zh: '地标仰望', en: 'Landmark' },
};

export const WEATHER_LABELS: Record<WeatherOverride, BilingualText> = {
  auto: { zh: '自动', en: 'Auto' },
  clear: { zh: '晴夜', en: 'Clear' },
  mist: { zh: '薄雾', en: 'Mist' },
  rain: { zh: '细雨', en: 'Rain' },
  snow: { zh: '冬雪', en: 'Snow' },
  fireworks: { zh: '庆典烟花', en: 'Fireworks' },
  launch_glow: { zh: '火箭炽焰', en: 'Launch Glow' },
};

export const ECONOMIC_ROLE_LABELS: Record<EconomicRole, BilingualText> = {
  colonial_port: { zh: '殖民海港与商贸', en: 'Colonial Seaport' },
  maritime_trade: { zh: '远洋航运枢纽', en: 'Maritime Gateway' },
  rail_hub: { zh: '铁路与物流中枢', en: 'Rail & Freight Hub' },
  steel_industrial: { zh: '钢铁与重工制造', en: 'Steel & Heavy Industry' },
  finance: { zh: '金融与资本中心', en: 'Global Finance' },
  energy: { zh: '能源与石化中心', en: 'Energy & Petrochemical' },
  aerospace: { zh: '航天与航空巨构', en: 'Aerospace & Spaceport' },
  tech_ai: { zh: '半导体 · 软件与 AI', en: 'Tech, Silicon & AI' },
  civic_capital: { zh: '宪政首都与博物中轴', en: 'Civic & Constitutional Capital' },
  frontier_gateway: { zh: '西进门户与公路通道', en: 'Frontier & Highway Gateway' },
  entertainment: { zh: '影视文化与旅游', en: 'Cinema & Entertainment' },
};

export const LENS_SHORT_LABELS: Record<AtlasLensId, BilingualText> = {
  relief: { zh: '立体浮雕', en: 'Relief' },
  territories: { zh: '疆域扩张', en: 'Territories' },
  population: { zh: '人口重心', en: 'Population' },
  arteries: { zh: '国家动脉', en: 'Arteries' },
  migration: { zh: '移民迁徙', en: 'Migration' },
  economy: { zh: '经济引擎', en: 'Economy' },
  energy: { zh: '能源版图', en: 'Energy' },
  innovation: { zh: '科创航天', en: 'Innovation' },
  milestones: { zh: '历史转折', en: 'Milestones' },
};

/**
 * Formats integer population nicely for Chinese & English museum HUD readouts.
 */
export function formatPopulation(pop: number, lang: Lang): string {
  const n = Math.max(0, Math.round(pop));
  if (n === 0) return lang === 'zh' ? '尚未建制' : 'Pre-census';
  if (lang === 'zh') {
    if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(2)} 亿`;
    if (n >= 10_000) return `${(n / 10_000).toFixed(1)} 万`;
    return n.toLocaleString('en-US');
  }
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString('en-US');
}

export function formatMiles(miles: number, lang: Lang): string {
  const n = Math.max(0, Math.round(miles));
  if (lang === 'zh') {
    if (n >= 10_000) return `${(n / 10_000).toFixed(1)} 万英里`;
    return `${n.toLocaleString('en-US')} 英里`;
  }
  return `${n.toLocaleString('en-US')} mi`;
}

export function formatAreaSqMi(sqMi: number, lang: Lang): string {
  const n = Math.max(0, Math.round(sqMi));
  return lang === 'zh'
    ? `${n.toLocaleString('en-US')} 平方英里`
    : `${n.toLocaleString('en-US')} sq mi`;
}

export function formatPercent(pct: number): string {
  return `${pct.toFixed(1)}%`;
}
