import type {
  CityRecord,
  CityRoleSpan,
  MicroMapId,
} from '../core/contracts';

/**
 * 34 Verified Historic United States Cities (1790–2025 Decennial Census & 2025 PEP).
 * Covers all 4 Flagship 3D Micro-Dioramas (NYC, Washington D.C., Flagstaff/Western Crossing,
 * Cape Canaveral/Space Coast) plus 30 major Atlantic, Midwest, Southern, Mountain & Pacific metros.
 */

export const CITY_POP_YEARS = [
  1790, 1800, 1810, 1820, 1830, 1840, 1850, 1860, 1870, 1880, 1890, 1900, 1910,
  1920, 1930, 1940, 1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020, 2025,
] as const;

const CENSUS_SOURCE = 'U.S. Census Bureau Decennial Census 1790–2020 & 2025 PEP';

function buildPopRecord(values: number[]): Record<number, number> {
  const rec: Record<number, number> = {};
  for (let i = 0; i < CITY_POP_YEARS.length; i++) {
    rec[CITY_POP_YEARS[i]] = values[i] ?? 0;
  }
  return rec;
}

export const US_CITIES_DATA: CityRecord[] = [
  // =========================================================================
  // 1. NEW YORK (FLAGSHIP: nyc)
  // =========================================================================
  {
    id: 'nyc',
    name: { zh: '纽约 · 曼哈顿下城', en: 'New York City' },
    state: 'NY',
    region: { zh: '东北部大西洋门户', en: 'Northeast Atlantic Gateway' },
    lat: 40.7128,
    lon: -74.006,
    foundedYear: 1624,
    popByYear: buildPopRecord([
      33131, 60515, 96373, 123706, 202589, 312710, 515547, 813669, 942292,
      1206299, 1515301, 3437202, 4766883, 5620048, 6930446, 7454995, 7891957,
      7781984, 7894862, 7071639, 7322564, 8008278, 8175133, 8804190, 8478000,
    ]),
    primaryRole: 'finance',
    rolesByEra: [
      { fromYear: 1776, toYear: 1850, role: 'colonial_port', label: { zh: '殖民海港与运河贸易门户', en: 'Colonial Seaport & Canal Hub' } },
      { fromYear: 1850, toYear: 1920, role: 'maritime_trade', label: { zh: '黄金之门移民港与工业商都', en: 'Golden Door Maritime Metropolis' } },
      { fromYear: 1920, toYear: 2026, role: 'finance', label: { zh: '全球金融与垂直都会中枢', en: 'Global Finance & Vertical Metropolis' } },
    ],
    summary: {
      zh: '自 1790 年起稳居全美第一大城市，从巴特里殖民木码头与伊利运河终点演进为世界金融与摩天楼之都。',
      en: 'America’s largest city since 1790, rising from colonial wharves and the Erie Canal terminus to global capital of finance and skyscrapers.',
    },
    milestones: [
      {
        year: 1825,
        title: { zh: '伊利运河通航', en: 'Erie Canal Opens' },
        detail: { zh: '打通五大湖至哈德逊河航运，确立纽约全美第一海港与金融霸权。', en: 'Linked the Great Lakes to the Atlantic, securing NYC’s commercial supremacy.' },
      },
      {
        year: 1886,
        title: { zh: '自由女神与布鲁克林大桥时代', en: 'Statue of Liberty & Golden Door' },
        detail: { zh: '1883 年悬索大桥与 1886 年火炬迎接逾 1,200 万埃利斯岛移民登岸。', en: 'Brooklyn Bridge (1883) and Lady Liberty (1886) welcomed 12M+ immigrants.' },
      },
      {
        year: 1931,
        title: { zh: 'Art Deco 摩天楼巅峰', en: 'Art Deco Skyscraper Race' },
        detail: { zh: '帝国大厦与华尔街尖塔在爵士年代拔地而起，定义现代城市天际线。', en: 'Empire State and Lower Manhattan spires forged the vertical city archetype.' },
      },
    ],
    source: CENSUS_SOURCE,
    isFlagship: true,
    flagshipMapId: 'nyc',
  },

  // =========================================================================
  // 2. PHILADELPHIA
  // =========================================================================
  {
    id: 'philadelphia',
    name: { zh: '费城', en: 'Philadelphia' },
    state: 'PA',
    region: { zh: '中大西洋工业走廊', en: 'Mid-Atlantic Corridor' },
    lat: 39.9526,
    lon: -75.1652,
    foundedYear: 1682,
    popByYear: buildPopRecord([
      28522, 41220, 53722, 63802, 80462, 93665, 121376, 565529, 674022,
      847170, 1046964, 1293697, 1549008, 1823779, 1950961, 1931334, 2071605,
      2002512, 1948609, 1688210, 1585577, 1517550, 1526006, 1603797, 1573900,
    ]),
    primaryRole: 'colonial_port',
    rolesByEra: [
      { fromYear: 1776, toYear: 1840, role: 'colonial_port', label: { zh: '立国摇篮与大西洋商港', en: 'Founding Capital & Seaport' } },
      { fromYear: 1840, toYear: 1960, role: 'steel_industrial', label: { zh: '“世界工坊”机车与制造业重镇', en: 'Workshop of the World Manufacturing' } },
      { fromYear: 1960, toYear: 2026, role: 'tech_ai', label: { zh: '高等教育与生物医药枢纽', en: 'Universities & Life Sciences Hub' } },
    ],
    summary: {
      zh: '《独立宣言》与《美国宪法》诞生地，19 世纪凭机车与纺织跃升“世界工坊”，今日以医学科研闻名。',
      en: 'Birthplace of the Declaration and Constitution; 19th-century “Workshop of the World” turned biomedical and university center.',
    },
    milestones: [
      {
        year: 1776,
        title: { zh: '独立厅签署《独立宣言》', en: 'Declaration Signed at Independence Hall' },
        detail: { zh: '1776 年独立与 1787 年制宪会议均在此举行，奠定联邦共和基石。', en: 'Hosted both the 1776 Declaration and 1787 Constitutional Convention.' },
      },
      {
        year: 1876,
        title: { zh: '建国百年世界博览会', en: '1876 Centennial Exposition' },
        detail: { zh: '展示蒸汽巨擎与电话发明，向全球宣告美国工业崛起。', en: 'Showcased the Corliss steam engine and Bell’s telephone to 10M visitors.' },
      },
      {
        year: 1945,
        title: { zh: 'ENIAC 电子计算机诞生', en: 'ENIAC Electronic Computer Built' },
        detail: { zh: '宾夕法尼亚大学建成全球首台通用可编程电子计算机。', en: 'University of Pennsylvania unveiled the first programmable electronic computer.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 3. BOSTON
  // =========================================================================
  {
    id: 'boston',
    name: { zh: '波士顿', en: 'Boston' },
    state: 'MA',
    region: { zh: '新英格兰', en: 'New England' },
    lat: 42.3601,
    lon: -71.0589,
    foundedYear: 1630,
    popByYear: buildPopRecord([
      18320, 24937, 33787, 43298, 61392, 93383, 136881, 177840, 250526,
      362839, 448477, 560892, 670585, 748060, 781188, 770816, 801444,
      697197, 641071, 562994, 574283, 589141, 617594, 675647, 673458,
    ]),
    primaryRole: 'tech_ai',
    rolesByEra: [
      { fromYear: 1776, toYear: 1870, role: 'colonial_port', label: { zh: '独立革命火种与远洋快船港', en: 'Revolutionary Port & Clipper Trade' } },
      { fromYear: 1870, toYear: 1960, role: 'finance', label: { zh: '新英格兰金融、教育与制造中心', en: 'New England Finance & Academia' } },
      { fromYear: 1960, toYear: 2026, role: 'tech_ai', label: { zh: '大学科研、机器人与生命科学之都', en: 'Global R&D, Biotech & Robotics Hub' } },
    ],
    summary: {
      zh: '美国独立革命策源地，依托哈佛与 MIT 成为全球密度最高的生命科学、高等教育与硬科技集群。',
      en: 'Cradle of the American Revolution, anchored by Harvard and MIT as a premier global hub for biotech, robotics, and academia.',
    },
    milestones: [
      {
        year: 1773,
        title: { zh: '波士顿倾茶事件', en: 'Boston Tea Party' },
        detail: { zh: '点燃十三州反抗殖民统治与独立战争的导火索。', en: 'Catalyzed colonial resistance leading directly to the Revolutionary War.' },
      },
      {
        year: 1897,
        title: { zh: '北美首条地铁通车', en: 'America’s First Subway Opens' },
        detail: { zh: '特里蒙特街地下有轨电车开通，引领美国城市轨道交通先河。', en: 'Tremont Street Subway launched underground urban transit in the U.S.' },
      },
      {
        year: 1961,
        title: { zh: 'MIT 研制阿波罗导航计算机', en: 'MIT Builds Apollo Guidance Computer' },
        detail: { zh: '查尔斯河畔实验室为阿波罗登月奠定实时软件与微芯片基石。', en: 'Instrumentation Lab pioneered real-time flight software for the Moon landings.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 4. WASHINGTON, D.C. (FLAGSHIP: dc)
  // =========================================================================
  {
    id: 'dc',
    name: { zh: '华盛顿特区 · 国家广场', en: 'Washington, D.C.' },
    state: 'DC',
    region: { zh: '切萨皮克波托马克走廊', en: 'Chesapeake–Potomac Corridor' },
    lat: 38.9072,
    lon: -77.0369,
    foundedYear: 1790,
    popByYear: buildPopRecord([
      0, 8144, 15471, 23336, 30261, 33745, 51687, 75080, 131700,
      177624, 230392, 278718, 331069, 437571, 486869, 663091, 802178,
      763956, 756510, 638333, 606900, 572059, 601723, 689545, 702250,
    ]),
    primaryRole: 'civic_capital',
    rolesByEra: [
      { fromYear: 1790, toYear: 2026, role: 'civic_capital', label: { zh: '合众国宪政首都与史密森尼博物中轴', en: 'Constitutional Capital & Museum Axis' } },
    ],
    summary: {
      zh: '1790 年依宪法专为联邦规划的新都，从波托马克沼泽演变为大理石纪念中轴与民权历史的见证地。',
      en: 'Purpose-built federal capital along the Potomac, evolving from tidal marshes into an iconic marble axis of democracy and museums.',
    },
    milestones: [
      {
        year: 1793,
        title: { zh: '国会大厦奠基', en: 'Capitol Cornerstone Laid' },
        detail: { zh: '华盛顿沿朗方对称中轴奠基，确立国会山至波托马克的公民空间。', en: 'George Washington set the cornerstone anchoring L’Enfant’s ceremonial Mall.' },
      },
      {
        year: 1863,
        title: { zh: '内战冬雪加冕铁穹', en: 'Cast-Iron Dome Crowned in Civil War' },
        detail: { zh: '林肯在战火中坚持完工国会穹顶，昭示联邦统一不可动摇。', en: 'Statue of Freedom crowned the Capitol Dome amid Civil War snowfall.' },
      },
      {
        year: 1963,
        title: { zh: '林肯纪念堂平权大游行', en: 'March on Washington' },
        detail: { zh: '25 万民众聚首倒影池畔，聆听《我有一个梦想》改变美国民权史。', en: '250,000 citizens gathered at the Reflecting Pool for Dr. King’s address.' },
      },
    ],
    source: CENSUS_SOURCE,
    isFlagship: true,
    flagshipMapId: 'dc',
  },

  // =========================================================================
  // 5. BALTIMORE
  // =========================================================================
  {
    id: 'baltimore',
    name: { zh: '巴尔的摩', en: 'Baltimore' },
    state: 'MD',
    region: { zh: '中大西洋切萨皮克湾', en: 'Mid-Atlantic Chesapeake' },
    lat: 39.2904,
    lon: -76.6122,
    foundedYear: 1729,
    popByYear: buildPopRecord([
      13503, 26514, 46555, 62738, 80620, 102313, 169054, 212418, 267354,
      332313, 434439, 508957, 558485, 733826, 804874, 859100, 949708,
      939024, 905759, 786775, 736014, 651154, 620961, 585708, 568271,
    ]),
    primaryRole: 'maritime_trade',
    rolesByEra: [
      { fromYear: 1776, toYear: 1830, role: 'colonial_port', label: { zh: '快帆船造船与面粉出口港', en: 'Clipper Shipbuilding & Grain Port' } },
      { fromYear: 1830, toYear: 1965, role: 'rail_hub', label: { zh: '美铁发源地与大西洋深水港', en: 'Birthplace of U.S. Rail & Deep Port' } },
      { fromYear: 1965, toYear: 2026, role: 'maritime_trade', label: { zh: '港口物流与约翰斯·霍普金斯医学中心', en: 'Maritime Logistics & Medical Research' } },
    ],
    summary: {
      zh: '美国首条商业铁路（B&O）发源地与国歌《星条旗》诞生地，19 世纪曾稳居全美第二大城市。',
      en: 'Birthplace of the B&O Railroad and the Star-Spangled Banner; America’s #2 city in the mid-19th century.',
    },
    milestones: [
      {
        year: 1814,
        title: { zh: '麦克亨利堡保卫战', en: 'Defense of Fort McHenry' },
        detail: { zh: '1812 年战争炮火中激发弗朗西斯·斯科特·基写下美国国歌。', en: 'Inspired Francis Scott Key to pen The Star-Spangled Banner.' },
      },
      {
        year: 1830,
        title: { zh: '巴尔的摩—俄亥俄铁路通车', en: 'B&O Railroad Launches' },
        detail: { zh: '开通美国最早的商业客货运铁路，揭开蒸汽铁道时代序幕。', en: 'Opened America’s first common-carrier railroad.' },
      },
      {
        year: 1876,
        title: { zh: '约翰斯·霍普金斯大学创立', en: 'Johns Hopkins University Founded' },
        detail: { zh: '开创美国现代研究型大学与临床医学教学模式。', en: 'Pioneered the modern American research university and teaching hospital.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 6. CHARLESTON
  // =========================================================================
  {
    id: 'charleston',
    name: { zh: '查尔斯顿', en: 'Charleston' },
    state: 'SC',
    region: { zh: '东南大西洋低地', en: 'Southeast Atlantic Lowcountry' },
    lat: 32.7765,
    lon: -79.9311,
    foundedYear: 1670,
    popByYear: buildPopRecord([
      16359, 18824, 24711, 24780, 30289, 29261, 42985, 40522, 48956,
      49984, 54955, 55807, 58833, 67957, 62265, 71275, 70174,
      65925, 66945, 69510, 80414, 96650, 120083, 150227, 157665,
    ]),
    primaryRole: 'colonial_port',
    rolesByEra: [
      { fromYear: 1776, toYear: 1865, role: 'colonial_port', label: { zh: '南方首席殖民港口与商埠', en: 'Premier Southern Colonial Port' } },
      { fromYear: 1865, toYear: 1980, role: 'maritime_trade', label: { zh: '海军港埠与历史建筑名城', en: 'Naval Harbor & Historic Preservation' } },
      { fromYear: 1980, toYear: 2026, role: 'aerospace', label: { zh: '集装箱深水港与航空总装基地', en: 'Container Port & Aerospace Assembly' } },
    ],
    summary: {
      zh: '1790 年全美第四大城与南方历史门户，萨姆特堡打响内战第一枪，今日融合历史遗存与现代航运航空。',
      en: 'Fourth-largest U.S. city in 1790 and site of Fort Sumter; today a thriving deep-water port and aerospace hub.',
    },
    milestones: [
      {
        year: 1790,
        title: { zh: '位列建国四大商港', en: 'Fourth-Largest City in 1790 Census' },
        detail: { zh: '作为南方最繁华的跨大西洋港口连接稻米、靛蓝与海外贸易。', en: 'Served as the wealthiest colonial seaport of the American South.' },
      },
      {
        year: 1861,
        title: { zh: '萨姆特堡炮声打响内战', en: 'Fort Sumter Ignites the Civil War' },
        detail: { zh: '1861 年 4 月 12 日港湾炮火开启决定联邦命运的南北战争。', en: 'April 12, 1861 bombardment opened the American Civil War.' },
      },
      {
        year: 2011,
        title: { zh: '现代宽体客机总装与深水港转型', en: 'Modern Aerospace & Deep-Port Boom' },
        detail: { zh: '成为东南沿海重要集装箱枢纽与波音 787 梦想客机总装基地。', en: 'Became a major East Coast container gateway and 787 Dreamliner hub.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 7. RICHMOND
  // =========================================================================
  {
    id: 'richmond',
    name: { zh: '里士满', en: 'Richmond' },
    state: 'VA',
    region: { zh: '上南方詹姆斯河谷', en: 'Upper South · James River' },
    lat: 37.5407,
    lon: -77.436,
    foundedYear: 1737,
    popByYear: buildPopRecord([
      3761, 5737, 9735, 12067, 16060, 20153, 27570, 37910, 51038,
      63600, 81388, 85050, 127628, 171667, 182929, 193042, 230310,
      219958, 249621, 219214, 203056, 197790, 204214, 226610, 233655,
    ]),
    primaryRole: 'civic_capital',
    rolesByEra: [
      { fromYear: 1776, toYear: 1865, role: 'colonial_port', label: { zh: '弗吉尼亚首府与特雷德加铸铁厂', en: 'Virginia Capital & Ironworks' } },
      { fromYear: 1865, toYear: 1950, role: 'rail_hub', label: { zh: '有轨电车先驱与南方铁道枢纽', en: 'Electric Streetcar Pioneer & Rail Hub' } },
      { fromYear: 1950, toYear: 2026, role: 'finance', label: { zh: '联邦储备金融区与区域服务枢纽', en: 'Federal Reserve Finance & Civic Hub' } },
    ],
    summary: {
      zh: '帕特里克·亨利高呼“不自由毋宁死”之地，1888 年建成全球首条商业电动有轨电车系统。',
      en: 'Site of Patrick Henry’s “Give me liberty” speech and the world’s first successful electric streetcar network (1888).',
    },
    milestones: [
      {
        year: 1775,
        title: { zh: '圣约翰教堂“自由演说”', en: '“Give Me Liberty” Speech' },
        detail: { zh: '帕特里克·亨利的演说动员弗吉尼亚投身美国独立战争。', en: 'Patrick Henry rallied Virginia toward independence at St. John’s Church.' },
      },
      {
        year: 1888,
        title: { zh: '首套城市电动有轨电车运行', en: 'First Electric Streetcar System' },
        detail: { zh: '弗兰克·斯普拉格建成电动电车网，引领全美近代城市公交革命。', en: 'Frank Sprague’s electric trolley network transformed urban transit worldwide.' },
      },
      {
        year: 1914,
        title: { zh: '设立第五联邦储备银行', en: 'Federal Reserve Bank of Richmond' },
        detail: { zh: '成为大西洋中部金融结算与商业总部重镇。', en: 'Anchored Mid-Atlantic regional banking and commerce.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 8. PITTSBURGH
  // =========================================================================
  {
    id: 'pittsburgh',
    name: { zh: '匹兹堡', en: 'Pittsburgh' },
    state: 'PA',
    region: { zh: '阿巴拉契亚三河谷', en: 'Appalachian Three Rivers' },
    lat: 40.4406,
    lon: -79.9959,
    foundedYear: 1758,
    popByYear: buildPopRecord([
      376, 1565, 4768, 7248, 12568, 21115, 46601, 49221, 86076,
      156389, 238617, 321616, 533905, 588343, 669817, 671659, 676806,
      604332, 520117, 423938, 369879, 334563, 305704, 302971, 307668,
    ]),
    primaryRole: 'steel_industrial',
    rolesByEra: [
      { fromYear: 1776, toYear: 1860, role: 'frontier_gateway', label: { zh: '俄亥俄河起点与西进门户', en: 'Gateway to the Ohio Valley' } },
      { fromYear: 1860, toYear: 1980, role: 'steel_industrial', label: { zh: '美国“钢铁之城”与煤炭炼焦中心', en: 'America’s Steel City & Coal Foundry' } },
      { fromYear: 1980, toYear: 2026, role: 'tech_ai', label: { zh: '机器人、自动驾驶与医疗转型典范', en: 'Robotics, Autonomous & Medical Hub' } },
    ],
    summary: {
      zh: '三河交汇锻造出美国工业时代的钢铁脊梁，20 世纪末成功由烟囱工业城蜕变为机器人与医疗名城。',
      en: 'Forged the steel beams of industrial America at the Three Rivers, then reinvented itself around CMU robotics and healthcare.',
    },
    milestones: [
      {
        year: 1875,
        title: { zh: '卡内基埃德加·汤姆森钢厂投产', en: 'Carnegie Bessemer Steel Mill Opens' },
        detail: { zh: '大规模炼钢为跨洲铁路与摩天楼时代提供廉价优质钢材。', en: 'Mass-produced Bessemer steel for America’s railroads, bridges, and skyscrapers.' },
      },
      {
        year: 1920,
        title: { zh: 'KDKA 发出首套商业广播电波', en: 'First Commercial Radio Broadcast (KDKA)' },
        detail: { zh: '西屋电气开启全美大众无线电广播纪元。', en: 'Westinghouse’s KDKA launched commercial radio broadcasting across the U.S.' },
      },
      {
        year: 1979,
        title: { zh: '卡内基梅隆成立全球首个机器人研究所', en: 'CMU Robotics Institute Founded' },
        detail: { zh: '引领铁锈带向人工智能、自动驾驶与生物医学成功转型。', en: 'Catalyzed Pittsburgh’s post-steel pivot into robotics and AI.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 9. BUFFALO
  // =========================================================================
  {
    id: 'buffalo',
    name: { zh: '布法罗', en: 'Buffalo' },
    state: 'NY',
    region: { zh: '五大湖伊利湖口', en: 'Great Lakes · Lake Erie' },
    lat: 42.8864,
    lon: -78.8784,
    foundedYear: 1801,
    popByYear: buildPopRecord([
      0, 0, 1508, 2095, 8668, 18213, 42261, 81129, 117714,
      155134, 255664, 352387, 423715, 506775, 573076, 575901, 580132,
      532759, 462768, 357870, 328123, 292648, 261310, 278349, 276617,
    ]),
    primaryRole: 'rail_hub',
    rolesByEra: [
      { fromYear: 1825, toYear: 1890, role: 'maritime_trade', label: { zh: '伊利运河西端与谷物转运巨港', en: 'Erie Canal Terminus & Grain Port' } },
      { fromYear: 1890, toYear: 1960, role: 'steel_industrial', label: { zh: '尼亚加拉交流电与钢铁面粉工业都', en: 'Niagara Hydro-Electric & Steel Hub' } },
      { fromYear: 1960, toYear: 2026, role: 'rail_hub', label: { zh: '美加边境物流与清洁水电走廊', en: 'Cross-Border Logistics & Hydro Hub' } },
    ],
    summary: {
      zh: '1825 年伊利运河终点造就的五大湖奇迹，1896 年借尼亚加拉水电率先实现远距离交流电城市照明。',
      en: 'Boomtown terminus of the 1825 Erie Canal and first major U.S. city powered by long-distance Niagara AC hydroelectricity.',
    },
    milestones: [
      {
        year: 1825,
        title: { zh: '伊利运河西端通航', en: 'Erie Canal Terminus Opens' },
        detail: { zh: '中西部粮食在此换装驳船东下纽约，发明世界首批机械粮仓。', en: 'Became the grain-transfer gateway of the Great Lakes, inventing the grain elevator.' },
      },
      {
        year: 1896,
        title: { zh: '尼亚加拉交流电点亮“光明之城”', en: 'Niagara AC Power Illuminates Buffalo' },
        detail: { zh: '特斯拉与西屋交流电输电成功，开启现代电网时代。', en: 'Tesla–Westinghouse AC transmission from Niagara Falls ushered in the modern grid.' },
      },
      {
        year: 1901,
        title: { zh: '泛美博览会展示电气世纪', en: 'Pan-American Exposition' },
        detail: { zh: '20 万盏电灯照耀湖畔，展现美国跨入 20 世纪工业巅峰。', en: 'Dazzled 8 million visitors with electric architecture at Buffalo’s industrial zenith.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 10. NEW ORLEANS
  // =========================================================================
  {
    id: 'new_orleans',
    name: { zh: '新奥尔良', en: 'New Orleans' },
    state: 'LA',
    region: { zh: '密西西比河三角洲', en: 'Mississippi River Delta' },
    lat: 29.9511,
    lon: -90.0715,
    foundedYear: 1718,
    popByYear: buildPopRecord([
      0, 0, 17242, 27176, 46082, 102193, 116375, 168675, 191418,
      216090, 242039, 287104, 339075, 387219, 458762, 494537, 570445,
      627525, 593471, 557515, 496938, 484674, 343829, 383997, 362701,
    ]),
    primaryRole: 'maritime_trade',
    rolesByEra: [
      { fromYear: 1803, toYear: 1880, role: 'maritime_trade', label: { zh: '密西西比出海口与南方第一大港', en: 'Mississippi Outlet & Cotton Port' } },
      { fromYear: 1880, toYear: 1960, role: 'entertainment', label: { zh: '爵士乐摇篮与墨西哥湾航运中心', en: 'Birthplace of Jazz & Gulf Port' } },
      { fromYear: 1960, toYear: 2026, role: 'energy', label: { zh: '河海大港、火箭总装与文化名城', en: 'Port Logistics, Michoud Aerospace & Culture' } },
    ],
    summary: {
      zh: '1803 年路易斯安那购地的核心战略港口，密西西比流域出海咽喉，更是美国爵士乐的灵魂故乡。',
      en: 'Strategic crown jewel of the 1803 Louisiana Purchase, outlet of the Mississippi Basin, and birthplace of American jazz.',
    },
    milestones: [
      {
        year: 1803,
        title: { zh: '路易斯安那购地入主合众国', en: 'Louisiana Purchase Transfer' },
        detail: { zh: '法国移交卡比尔多广场主权，美国掌控整个密西西比河出海口。', en: 'Transfer at the Cabildo secured U.S. navigation of the entire Mississippi Basin.' },
      },
      {
        year: 1840,
        title: { zh: '跃居全美第三大城市', en: 'Third-Largest U.S. City (1840)' },
        detail: { zh: '汽船时代鼎盛期成为北美内河贸易与墨西哥湾出海霸主。', en: 'Steamboat commerce lifted New Orleans past 100,000 residents.' },
      },
      {
        year: 1900,
        title: { zh: '爵士乐在刚果广场与街头诞生', en: 'Birth of American Jazz' },
        detail: { zh: '融合非裔节奏、布鲁斯与铜管乐，孕育影响全球的美国原创音乐。', en: 'Fused African rhythms, blues, and brass bands into America’s signature art form.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 11. ST. LOUIS
  // =========================================================================
  {
    id: 'st_louis',
    name: { zh: '圣路易斯', en: 'St. Louis' },
    state: 'MO',
    region: { zh: '密西西比中游交汇带', en: 'Mid-Mississippi Confluence' },
    lat: 38.627,
    lon: -90.1994,
    foundedYear: 1764,
    popByYear: buildPopRecord([
      0, 0, 1600, 4598, 4977, 16469, 77860, 160773, 310864,
      350518, 451770, 575238, 687029, 772897, 821960, 816048, 856796,
      750026, 622236, 453085, 396685, 348189, 319294, 301578, 279695,
    ]),
    primaryRole: 'frontier_gateway',
    rolesByEra: [
      { fromYear: 1803, toYear: 1875, role: 'frontier_gateway', label: { zh: '“西部之门”探险与河运枢纽', en: 'Gateway to the West & River Hub' } },
      { fromYear: 1875, toYear: 1965, role: 'rail_hub', label: { zh: '跨密西西比铁路与航天制造基地', en: 'Trans-Mississippi Rail & Aerospace' } },
      { fromYear: 1965, toYear: 2026, role: 'aerospace', label: { zh: '生物农业科技与航空防务枢纽', en: 'AgTech, Bio-Research & Aerospace' } },
    ],
    summary: {
      zh: '密苏里河与密西西比河交汇处的“西部之门”，路易斯与克拉克启程地，1870–1910 年间稳居全美第四大城。',
      en: '“Gateway to the West” at the Missouri–Mississippi confluence, launch point of Lewis & Clark and fourth-largest U.S. city in 1900.',
    },
    milestones: [
      {
        year: 1804,
        title: { zh: '路易斯与克拉克西征启程', en: 'Lewis & Clark Expedition Departs' },
        detail: { zh: '自圣路易斯出发溯密苏里河直抵太平洋，勘测西部山河。', en: 'Set out from St. Louis to chart the Louisiana Territory to the Pacific.' },
      },
      {
        year: 1874,
        title: { zh: '伊兹钢铁拱桥飞跨密西西比', en: 'Eads Bridge Spans the Mississippi' },
        detail: { zh: '世界首座大型合金钢拱桥将东西铁路网牢固贯通。', en: 'First major alloy-steel bridge linked eastern and western railroads.' },
      },
      {
        year: 1965,
        title: { zh: '630 英尺不锈钢大拱门合龙', en: 'Gateway Arch Completed' },
        detail: { zh: '萨里宁设计的不锈钢抛物线巨拱纪念美国百年西进史诗。', en: 'Eero Saarinen’s 630-ft stainless arch memorialized westward expansion.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 12. CINCINNATI
  // =========================================================================
  {
    id: 'cincinnati',
    name: { zh: '辛辛那提', en: 'Cincinnati' },
    state: 'OH',
    region: { zh: '俄亥俄河谷', en: 'Ohio River Valley' },
    lat: 39.1031,
    lon: -84.512,
    foundedYear: 1788,
    popByYear: buildPopRecord([
      0, 750, 2540, 9642, 24831, 46338, 115435, 161044, 216239,
      255139, 296908, 325902, 363591, 401247, 451160, 455610, 503998,
      502550, 452524, 385457, 364040, 331285, 296943, 309317, 314915,
    ]),
    primaryRole: 'rail_hub',
    rolesByEra: [
      { fromYear: 1800, toYear: 1870, role: 'frontier_gateway', label: { zh: '“西方皇后城”首座内陆大都会', en: 'Queen City of the West · First Boomtown' } },
      { fromYear: 1870, toYear: 1960, role: 'steel_industrial', label: { zh: '机床、日化与铁路制造枢纽', en: 'Machine Tools, Consumer Goods & Rail' } },
      { fromYear: 1960, toYear: 2026, role: 'aerospace', label: { zh: '消费巨头总部与喷气发动机研发地', en: 'Consumer HQs & Jet Propulsion Hub' } },
    ],
    summary: {
      zh: '1850 年跃居全美第六大城的首座内陆工业大都会，1880 年全美人口重心正行经其对岸。',
      en: 'America’s first great interior boomtown, standing right beside the 1880 U.S. Mean Center of Population.',
    },
    milestones: [
      {
        year: 1850,
        title: { zh: '人口破十万成首座内陆都会', en: 'First Interior City Past 100,000' },
        detail: { zh: '依托俄亥俄河汽船与食品加工跃居全美第六大城市。', en: 'Ohio River steamboats made Cincinnati the sixth-largest U.S. city.' },
      },
      {
        year: 1867,
        title: { zh: '罗布林悬索桥（布鲁克林大桥原型）', en: 'Roebling Suspension Bridge Opens' },
        detail: { zh: '通车时为世界最长悬索桥，直接孕育 1883 年布鲁克林大桥工艺。', en: 'World’s longest suspension bridge at opening; prototype for the Brooklyn Bridge.' },
      },
      {
        year: 1880,
        title: { zh: '全美人口重心抵近俄亥俄河畔', en: 'U.S. Mean Center of Population Arrives' },
        detail: { zh: '1880 年普查人口重心落于辛辛那提西南郊，见证中西部崛起。', en: 'The 1880 Census placed the nation’s demographic midpoint just across the river.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 13. CHICAGO
  // =========================================================================
  {
    id: 'chicago',
    name: { zh: '芝加哥', en: 'Chicago' },
    state: 'IL',
    region: { zh: '五大湖中西部心脏', en: 'Great Lakes · Midwest Heart' },
    lat: 41.8781,
    lon: -87.6298,
    foundedYear: 1833,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 4470, 29963, 112172, 298977,
      503185, 1099850, 1698575, 2185283, 2701705, 3376438, 3396808, 3620962,
      3550404, 3366957, 3005072, 2783726, 2896016, 2695598, 2746388, 2721308,
    ]),
    primaryRole: 'rail_hub',
    rolesByEra: [
      { fromYear: 1833, toYear: 1871, role: 'frontier_gateway', label: { zh: '运河与粮食期货崛起之城', en: 'Canal & Prairie Grain Boomtown' } },
      { fromYear: 1871, toYear: 1965, role: 'rail_hub', label: { zh: '北美铁路总枢纽与摩天楼发源地', en: 'Rail Capital & Birthplace of Skyscrapers' } },
      { fromYear: 1965, toYear: 2026, role: 'finance', label: { zh: '期货金融、航空货运与科研中枢', en: 'Derivatives Finance, Aviation & Science' } },
    ],
    summary: {
      zh: '人类史上增长最快的城市奇迹之一：从 1840 年 4 千人飙升至 1890 年破百万，诞生世界首座钢架摩天楼与 66 号公路起点。',
      en: 'One of history’s fastest-growing cities—from 4,470 in 1840 to over 1M by 1890—inventing the steel skyscraper and starting Route 66.',
    },
    milestones: [
      {
        year: 1871,
        title: { zh: '芝加哥大火与钢构摩天楼诞生', en: 'Great Fire & First Steel Skyscraper' },
        detail: { zh: '浴火重生后于 1885 年建成家庭保险大楼，开创现代摩天楼建筑学派。', en: 'Rebuilding sparked the Chicago School and the 1885 steel-framed Home Insurance Building.' },
      },
      {
        year: 1893,
        title: { zh: '哥伦布世界博览会（白色之城）', en: 'World’s Columbian Exposition' },
        detail: { zh: '吸引 2,700 万观众，展示交流电、摩天轮与城市规划新典范。', en: '27 million visitors saw AC illumination, the Ferris Wheel, and White City architecture.' },
      },
      {
        year: 1926,
        title: { zh: '美国 66 号公路零英里起点', en: 'Mile Zero of U.S. Route 66' },
        detail: { zh: '密歇根大道起点串联中西部工业腹地与太平洋海岸。', en: 'Adams St & Michigan Ave anchored the 2,448-mile highway to Santa Monica.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 14. DETROIT
  // =========================================================================
  {
    id: 'detroit',
    name: { zh: '底特律', en: 'Detroit' },
    state: 'MI',
    region: { zh: '五大湖汽车工业带', en: 'Great Lakes Auto Belt' },
    lat: 42.3314,
    lon: -83.0458,
    foundedYear: 1701,
    popByYear: buildPopRecord([
      0, 0, 0, 1422, 2222, 9102, 21019, 45619, 79577,
      116340, 205876, 285704, 465766, 993678, 1568662, 1623452, 1849568,
      1670144, 1511482, 1203339, 1027974, 951270, 713777, 639111, 645705,
    ]),
    primaryRole: 'steel_industrial',
    rolesByEra: [
      { fromYear: 1776, toYear: 1900, role: 'maritime_trade', label: { zh: '五大湖海峡商埠与造船港', en: 'Great Lakes Straits & Shipbuilding' } },
      { fromYear: 1900, toYear: 1975, role: 'steel_industrial', label: { zh: '全球“汽车之城”与现代流水线之都', en: 'Motor City & Mass-Assembly Pioneer' } },
      { fromYear: 1975, toYear: 2026, role: 'steel_industrial', label: { zh: '电动出行工程与都市复兴试验场', en: 'EV Mobility Engineering & Urban Revival' } },
    ],
    summary: {
      zh: '20 世纪大规模工业流水线与“车轮上的美国”心脏，1950 年人口达 185 万，孕育摩城音乐与现代汽车文明。',
      en: 'Heart of 20th-century mass assembly and America on wheels, peaking at 1.85M in 1950 and birthing Motown.',
    },
    milestones: [
      {
        year: 1913,
        title: { zh: '福特海兰帕克移动流水线', en: 'Ford Moving Assembly Line' },
        detail: { zh: '将 T 型车装配时间缩至 93 分钟，彻底改写全球制造业与美国出行。', en: 'Slashed Model T assembly to 93 minutes, putting America on wheels.' },
      },
      {
        year: 1942,
        title: { zh: '二战“民主兵工厂”', en: 'Arsenal of Democracy' },
        detail: { zh: '汽车厂全面转产轰炸机、坦克与军用引擎，铸就工业产能奇迹。', en: 'Auto plants converted to produce Willow Run bombers, tanks, and engines.' },
      },
      {
        year: 1959,
        title: { zh: '摩城唱片（Motown）风靡世界', en: 'Motown Sound Reshapes Pop Culture' },
        detail: { zh: '非裔大迁徙凝聚的文化能量让底特律之声响彻全球。', en: 'Great Migration talent turned Detroit into a global capital of soul and pop.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 15. CLEVELAND
  // =========================================================================
  {
    id: 'cleveland',
    name: { zh: '克利夫兰', en: 'Cleveland' },
    state: 'OH',
    region: { zh: '五大湖伊利湖南岸', en: 'Great Lakes · South Erie' },
    lat: 41.4993,
    lon: -81.6944,
    foundedYear: 1796,
    popByYear: buildPopRecord([
      0, 0, 0, 606, 1076, 6071, 17034, 43417, 92829,
      160146, 261353, 381768, 560663, 796841, 900429, 878336, 914808,
      876050, 750903, 573822, 505616, 478403, 396815, 372624, 365379,
    ]),
    primaryRole: 'steel_industrial',
    rolesByEra: [
      { fromYear: 1830, toYear: 1870, role: 'maritime_trade', label: { zh: '俄亥俄运河湖港与铁矿转运站', en: 'Ohio Canal & Iron-Ore Lake Port' } },
      { fromYear: 1870, toYear: 1965, role: 'steel_industrial', label: { zh: '标准石油发源地与五大湖钢铁巨擘', en: 'Standard Oil & Steel Industrial Giant' } },
      { fromYear: 1965, toYear: 2026, role: 'tech_ai', label: { zh: '顶尖医疗中心与航空航天测试基地', en: 'World-Class Medical & NASA Glenn Hub' } },
    ],
    summary: {
      zh: '伊利湖铁矿与宾州煤炭交汇的镀金时代工业巨头，洛克菲勒标准石油发源地，1920 年居全美第五大城。',
      en: 'Gilded Age titan where Lake Superior ore met Appalachian coal; birthplace of Standard Oil and #5 U.S. city in 1920.',
    },
    milestones: [
      {
        year: 1870,
        title: { zh: '标准石油公司在克利夫兰创立', en: 'Standard Oil Founded' },
        detail: { zh: '洛克菲勒在此建立炼油帝国，推动美国迈入石油能源纪元。', en: 'Rockefeller built the refining hub that launched the modern oil economy.' },
      },
      {
        year: 1879,
        title: { zh: '世界首批电弧路灯照亮公共广场', en: 'First Electric Streetlights (Brush)' },
        detail: { zh: '查尔斯·布拉什在广场点亮 12 盏电弧灯，震撼全美城市夜空。', en: 'Charles Brush lit Public Square with electric arc streetlamps.' },
      },
      {
        year: 1970,
        title: { zh: '凯霍加河治理催生《清洁水法》', en: 'Cuyahoga Revival & Clean Water Act' },
        detail: { zh: '工业环保觉醒直接促成美国环保署成立与现代生态立法。', en: 'Environmental awakening helped spark the EPA and 1972 Clean Water Act.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 16. MINNEAPOLIS
  // =========================================================================
  {
    id: 'minneapolis',
    name: { zh: '明尼阿波利斯', en: 'Minneapolis' },
    state: 'MN',
    region: { zh: '密西西比河上游', en: 'Upper Mississippi Basin' },
    lat: 44.9778,
    lon: -93.265,
    foundedYear: 1856,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 0, 2564, 13066,
      46887, 164738, 202718, 301408, 380582, 464356, 492370, 521718,
      482872, 434400, 370951, 368383, 382618, 382578, 429954, 428579,
    ]),
    primaryRole: 'rail_hub',
    rolesByEra: [
      { fromYear: 1856, toYear: 1930, role: 'steel_industrial', label: { zh: '圣安东尼瀑布水力“世界面粉之都”', en: 'St. Anthony Falls Flour Milling Capital' } },
      { fromYear: 1930, toYear: 1980, role: 'rail_hub', label: { zh: '北部平原铁路与超级计算先驱', en: 'Northern Plains Rail & Supercomputing' } },
      { fromYear: 1980, toYear: 2026, role: 'tech_ai', label: { zh: '医疗器械与北部商业创新中心', en: 'MedTech & Northern Commerce Hub' } },
    ],
    summary: {
      zh: '密西西比河唯一天然大瀑布驱动的“面粉之城”，后转型为医疗器械、零售总部与绿色都会典范。',
      en: 'Powered by St. Anthony Falls to become the world’s flour milling capital, later evolving into a medical-device powerhouse.',
    },
    milestones: [
      {
        year: 1880,
        title: { zh: '跃居全球最大面粉研磨中心', en: 'World’s Flour Milling Capital' },
        detail: { zh: '水力磨坊加工北部大平原小麦，供养迅速膨胀的美国东岸都市。', en: 'Water-powered mills at St. Anthony Falls fed America’s industrial cities.' },
      },
      {
        year: 1957,
        title: { zh: '可穿戴心脏起搏器诞生', en: 'Wearable Pacemaker Invented' },
        detail: { zh: '明尼苏达大学与美敦力开创北美“医疗器械谷”。', en: 'Anchored Minnesota’s global medical-device corridor.' },
      },
      {
        year: 1972,
        title: { zh: '克雷超级计算机在双城启程', en: 'Supercomputing Era in Twin Cities' },
        detail: { zh: '西摩·克雷奠基现代高性能科学计算工业。', en: 'Control Data & Cray Research pioneered high-performance supercomputing.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 17. KANSAS CITY
  // =========================================================================
  {
    id: 'kansas_city',
    name: { zh: '堪萨斯城', en: 'Kansas City' },
    state: 'MO',
    region: { zh: '中部大平原核心', en: 'Central Great Plains' },
    lat: 39.0997,
    lon: -94.5786,
    foundedYear: 1838,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 0, 4418, 32260,
      55785, 132716, 163752, 248381, 324410, 399746, 399178, 456622,
      475539, 507087, 448159, 435146, 441545, 459787, 508090, 516032,
    ]),
    primaryRole: 'rail_hub',
    rolesByEra: [
      { fromYear: 1838, toYear: 1869, role: 'frontier_gateway', label: { zh: '圣菲、俄勒冈与加州三条古道总起点', en: 'Trailhead of Santa Fe & Oregon Trails' } },
      { fromYear: 1869, toYear: 1960, role: 'rail_hub', label: { zh: '大平原牲畜铁路枢纽与摇摆爵士之都', en: 'Plains Rail Hub & Swing Jazz Capital' } },
      { fromYear: 1960, toYear: 2026, role: 'rail_hub', label: { zh: '全美州际公路与多式联运中心', en: 'Heartland Interstate & Intermodal Hub' } },
    ],
    summary: {
      zh: '圣菲、俄勒冈与加州三大西进古道交汇点，1869 年汉尼拔桥通车奠定中部平原铁路与公路十字路口地位。',
      en: 'Starting point of the Santa Fe, Oregon, and California trails, bridged in 1869 to become the Plains’ rail and highway crossroads.',
    },
    milestones: [
      {
        year: 1869,
        title: { zh: '汉尼拔铁路桥飞越密苏里河', en: 'Hannibal Bridge Crosses the Missouri' },
        detail: { zh: '首座密苏里河铁路大桥将大平原牛群与粮产汇入堪萨斯城。', en: 'First rail bridge over the Missouri secured KC’s dominance over rival river towns.' },
      },
      {
        year: 1914,
        title: { zh: '联合车站落成见证铁道黄金期', en: 'Union Station Opens' },
        detail: { zh: '成为全美最繁忙的跨洲铁路客运枢纽之一。', en: 'Became one of America’s grandest transcontinental rail crossroads.' },
      },
      {
        year: 1930,
        title: { zh: '堪萨斯城摇摆爵士（Swing）爆发', en: 'Kansas City Swing Jazz Era' },
        detail: { zh: '贝西伯爵与查理·帕克孕育现代爵士与比波普革命。', en: 'Count Basie and Charlie Parker transformed American jazz along 18th & Vine.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 18. ATLANTA
  // =========================================================================
  {
    id: 'atlanta',
    name: { zh: '亚特兰大', en: 'Atlanta' },
    state: 'GA',
    region: { zh: '美国东南部阳光地带', en: 'Southeast Sunbelt' },
    lat: 33.749,
    lon: -84.388,
    foundedYear: 1837,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 2572, 9554, 21789,
      37409, 65533, 89872, 154839, 200616, 270366, 302288, 331314,
      487455, 496973, 425022, 394017, 416474, 420003, 498715, 520070,
    ]),
    primaryRole: 'rail_hub',
    rolesByEra: [
      { fromYear: 1837, toYear: 1925, role: 'rail_hub', label: { zh: '“终点站”南方铁路十字枢纽', en: '“Terminus” · Southern Rail Hub' } },
      { fromYear: 1925, toYear: 1980, role: 'civic_capital', label: { zh: '美国民权运动心脏与新南方商业首府', en: 'Civil Rights Cradle & New South Hub' } },
      { fromYear: 1980, toYear: 2026, role: 'entertainment', label: { zh: '全球最繁忙航空港、物流与影视科技中心', en: 'Global Aviation, Logistics & Film Hub' } },
    ],
    summary: {
      zh: '因铁路终点站“Terminus”而生，浴火重生为“新南方”商业首府、民权运动摇篮与全球最繁忙航空枢纽。',
      en: 'Born as rail town “Terminus,” rebuilt into the New South capital, cradle of the Civil Rights Movement, and world’s busiest air hub.',
    },
    milestones: [
      {
        year: 1837,
        title: { zh: '因西部与大西洋铁路“零英里桩”建城', en: 'Founded as Rail “Terminus”' },
        detail: { zh: '全美少有完全由铁路规划直接催生的大都会。', en: 'Founded specifically as the zero-milepost junction of Georgia railroads.' },
      },
      {
        year: 1957,
        title: { zh: '南方基督教领袖会议引领民权运动', en: 'Civil Rights Movement Headquarters' },
        detail: { zh: '马丁·路德·金故乡成为推动 1964 年《民权法案》的组织核心。', en: 'Dr. King’s hometown organized nonviolent campaigns reshaping U.S. democracy.' },
      },
      {
        year: 1996,
        title: { zh: '百年奥运会与世界级航空枢纽确立', en: '1996 Olympics & Global Aviation Hub' },
        detail: { zh: '哈茨菲尔德-杰克逊机场跃居全球客流榜首，驱动东南部经济腾飞。', en: 'Centennial Games and Hartsfield-Jackson Airport cemented global Sunbelt clout.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 19. MIAMI
  // =========================================================================
  {
    id: 'miami',
    name: { zh: '迈阿密', en: 'Miami' },
    state: 'FL',
    region: { zh: '南佛罗里达大西洋端', en: 'South Florida Peninsula' },
    lat: 25.7617,
    lon: -80.1918,
    foundedYear: 1896,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 1681, 5471, 29571, 110637, 172172, 249276,
      291688, 334859, 346865, 358548, 362470, 399457, 442241, 487014,
    ]),
    primaryRole: 'maritime_trade',
    rolesByEra: [
      { fromYear: 1896, toYear: 1945, role: 'rail_hub', label: { zh: '佛罗里达东岸铁路终点与热带度假城', en: 'Flagler Rail Terminus & Resort Boom' } },
      { fromYear: 1945, toYear: 1990, role: 'maritime_trade', label: { zh: '泛美航空门户与加勒比移民熔炉', en: 'Pan Am Gateway & Americas Melting Pot' } },
      { fromYear: 1990, toYear: 2026, role: 'finance', label: { zh: '美洲国际金融、邮轮与贸易大港', en: 'Americas Finance, Cruise & Trade Hub' } },
    ],
    summary: {
      zh: '1896 年佛罗里达东岸铁路修通方始建市的“魔法之城”，百年间成长为美国面向拉丁美洲的金融与航运门户。',
      en: 'Incorporated in 1896 when Flagler’s railroad reached Biscayne Bay; today America’s premier finance and maritime gateway to Latin America.',
    },
    milestones: [
      {
        year: 1896,
        title: { zh: '弗拉格勒铁路通车正式建市', en: 'Flagler Railroad Reaches Biscayne Bay' },
        detail: { zh: '朱莉娅·塔特尔力促铁路南延，使仅数百人的渔村开启爆发式增长。', en: 'Julia Tuttle convinced Henry Flagler to extend rail south, launching “The Magic City.”' },
      },
      {
        year: 1928,
        title: { zh: '泛美航空开辟美洲跨海航线', en: 'Pan Am Launches International Air Hub' },
        detail: { zh: '水上飞剪机将迈阿密打造成北美通往加勒比与南美的航空门户。', en: 'Clipper flying boats linked North America with Latin America and the Caribbean.' },
      },
      {
        year: 1960,
        title: { zh: '拉美移民浪潮重塑国际金融中心', en: 'Pan-American Cultural & Financial Hub' },
        detail: { zh: '成为美国双语国际商贸、邮轮母港与现代建筑地标之城。', en: 'Transformed into the bilingual banking, trade, and cruise capital of the Americas.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 20. DALLAS
  // =========================================================================
  {
    id: 'dallas',
    name: { zh: '达拉斯', en: 'Dallas' },
    state: 'TX',
    region: { zh: '得克萨斯大草原三角', en: 'Texas Prairie Triangle' },
    lat: 32.7767,
    lon: -96.797,
    foundedYear: 1841,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 0, 678, 3000,
      10358, 38067, 42638, 92104, 158976, 260475, 294734, 434462,
      679684, 844401, 904078, 1006877, 1188580, 1197816, 1304379, 1326087,
    ]),
    primaryRole: 'finance',
    rolesByEra: [
      { fromYear: 1841, toYear: 1930, role: 'rail_hub', label: { zh: '得州铁路交叉点与棉花商埠', en: 'Texas Rail Crossroads & Cotton Exchange' } },
      { fromYear: 1930, toYear: 1980, role: 'energy', label: { zh: '东得州石油金融与首块集成电路诞生地', en: 'Oil Finance & Integrated Circuit Pioneer' } },
      { fromYear: 1980, toYear: 2026, role: 'finance', label: { zh: '阳光地带金融、电信与航空超级枢纽', en: 'Sunbelt Finance, Telecom & Aviation Hub' } },
    ],
    summary: {
      zh: '凭铁路与石油金融崛起于无通航大河的内陆草原，1958 年杰克·基尔比在此发明世界首块集成电路。',
      en: 'Prairie metropolis forged by railroads and oil banking—where Jack Kilby invented the integrated circuit in 1958.',
    },
    milestones: [
      {
        year: 1873,
        title: { zh: '东西南北两大铁路在达拉斯交汇', en: 'Major Texas Railroads Intersect' },
        detail: { zh: '克服无大河通航劣势，一跃成为西南最大内陆商贸与金融中心。', en: 'Rail convergence turned a Trinity River crossing into a Southwestern hub.' },
      },
      {
        year: 1958,
        title: { zh: '德州仪器诞生首块集成电路', en: 'First Integrated Circuit Invented (TI)' },
        detail: { zh: '杰克·基尔比的微芯片原型拉开全球半导体与数字革命序幕。', en: 'Jack Kilby demonstrated the first working microchip at Texas Instruments.' },
      },
      {
        year: 1974,
        title: { zh: 'DFW 国际机场驱动都会区腾飞', en: 'DFW Airport Fuels Sunbelt Boom' },
        detail: { zh: '推动达拉斯-沃思堡跃居全美第四大都市圈与企业总部高地。', en: 'Made Dallas–Fort Worth a premier North American corporate and air gateway.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 21. HOUSTON
  // =========================================================================
  {
    id: 'houston',
    name: { zh: '休斯顿', en: 'Houston' },
    state: 'TX',
    region: { zh: '得克萨斯墨西哥湾', en: 'Texas Gulf Coast' },
    lat: 29.7604,
    lon: -95.3698,
    foundedYear: 1836,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 2396, 4845, 9382,
      16513, 27557, 44633, 78800, 138276, 292352, 384514, 596163,
      938219, 1232802, 1595138, 1630553, 1953631, 2099451, 2304580, 2390125,
    ]),
    primaryRole: 'energy',
    rolesByEra: [
      { fromYear: 1836, toYear: 1901, role: 'rail_hub', label: { zh: '河口运河与得州棉花铁路中心', en: 'Bayou Rail & Cotton Commerce' } },
      { fromYear: 1901, toYear: 1961, role: 'energy', label: { zh: '世界能源与深水航道石化之都', en: 'Global Energy & Ship Channel Capital' } },
      { fromYear: 1961, toYear: 2026, role: 'aerospace', label: { zh: '能源、载人航天控制与顶尖医学城', en: 'Energy, NASA Mission Control & Medical Hub' } },
    ],
    summary: {
      zh: '1901 年石油喷涌与 1914 年深水运河铸就“世界能源之都”，1969 年“休斯顿，静海基地”之声传遍月球，现居全美第四大城。',
      en: 'Forged by the 1901 oil boom and 1914 Ship Channel into the world’s energy capital and NASA’s Mission Control for the Moon.',
    },
    milestones: [
      {
        year: 1914,
        title: { zh: '休斯顿深水航道通海', en: 'Houston Ship Channel Opens' },
        detail: { zh: '将内陆河湾化作全美最大外贸吨位港口与石油炼化走廊。', en: 'Turned an inland bayou into America’s #1 port by foreign tonnage and energy hub.' },
      },
      {
        year: 1969,
        title: { zh: '约翰逊航天中心指挥阿波罗登月', en: '“Houston, Tranquility Base Here”' },
        detail: { zh: 'NASA 载人航天中心指挥人类首次踏足月球，赢得“太空城”美誉。', en: 'NASA Mission Control guided Apollo 11 to the lunar surface, earning “Space City.”' },
      },
      {
        year: 1982,
        title: { zh: '跃居全美第四大城市', en: 'Becomes America’s 4th-Largest City' },
        detail: { zh: '能源、航天与得州医学中心汇聚成高度多元化的阳光地带巨城。', en: 'Energy, aerospace, and Texas Medical Center drove sustained Sunbelt expansion.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 22. AUSTIN
  // =========================================================================
  {
    id: 'austin',
    name: { zh: '奥斯汀', en: 'Austin' },
    state: 'TX',
    region: { zh: '得克萨斯丘陵科技走廊', en: 'Texas Hill Country' },
    lat: 30.2672,
    lon: -97.7431,
    foundedYear: 1839,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 629, 3494, 4428,
      11013, 14575, 22258, 29860, 34876, 53120, 87930, 132459,
      186545, 251808, 345496, 465622, 656562, 790390, 961855, 993588,
    ]),
    primaryRole: 'tech_ai',
    rolesByEra: [
      { fromYear: 1839, toYear: 1965, role: 'civic_capital', label: { zh: '得州首府与得克萨斯大学城', en: 'Texas State Capital & University Town' } },
      { fromYear: 1965, toYear: 2026, role: 'tech_ai', label: { zh: '“硅丘”芯片制造、软件与新能源枢纽', en: '“Silicon Hills” Chips, Software & EV Hub' } },
    ],
    summary: {
      zh: '自 1839 年科罗拉多河畔首府发展为美国增速最快的“硅丘”科技、芯片与现场音乐重镇，百年人口翻涨近五十倍。',
      en: 'Texas capital turned “Silicon Hills” semiconductor, AI, and live-music boomtown—multiplying nearly 45× since 1900.',
    },
    milestones: [
      {
        year: 1883,
        title: { zh: '得克萨斯大学奥斯汀分校创立', en: 'University of Texas at Austin Opens' },
        detail: { zh: '奠定百余年后半导体研发与高新创业人才基础。', en: 'Built the research engine behind Austin’s late-20th-century tech surge.' },
      },
      {
        year: 1983,
        title: { zh: '微电子联盟与戴尔引爆“硅丘”', en: 'MCC & Dell Spark “Silicon Hills”' },
        detail: { zh: '吸引全美半导体实验室、个人电脑与软件企业密集落户。', en: 'Semiconductor consortia and Dell Computer ignited Austin’s tech explosion.' },
      },
      {
        year: 2022,
        title: { zh: '超级工厂与芯片制造新极点', en: 'Gigafactory & Advanced Chip Hub' },
        detail: { zh: '成为美国南部新能源车、AI 算力与先进芯片制造的核心节点。', en: 'Became a flagship Sunbelt center for EVs, AI infrastructure, and fabs.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 23. DENVER
  // =========================================================================
  {
    id: 'denver',
    name: { zh: '丹佛', en: 'Denver' },
    state: 'CO',
    region: { zh: '落基山前麓', en: 'Rocky Mountain Front Range' },
    lat: 39.7392,
    lon: -104.9903,
    foundedYear: 1858,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 0, 4749, 4759,
      35629, 106713, 133859, 213381, 256491, 287861, 322412, 415786,
      493887, 514678, 492365, 467610, 554636, 600158, 715522, 729019,
    ]),
    primaryRole: 'frontier_gateway',
    rolesByEra: [
      { fromYear: 1858, toYear: 1920, role: 'frontier_gateway', label: { zh: '派克峰淘金营与落基山铁路枢轴', en: 'Pikes Peak Gold & Mountain Rail Hub' } },
      { fromYear: 1920, toYear: 1980, role: 'energy', label: { zh: '西部矿产、能源与联防航空基地', en: 'Mountain Energy & Federal Center' } },
      { fromYear: 1980, toYear: 2026, role: 'aerospace', label: { zh: '商业航天、清洁能源与山脉都会首府', en: 'Aerospace, Clean Energy & Mountain Hub' } },
    ],
    summary: {
      zh: '海拔一英里的“里高城”，诞生于 1858 年落基山淘金潮，现为大平原与落基山之间最大的航空航天与能源枢纽。',
      en: 'The “Mile High City,” born in the 1858 Pikes Peak Gold Rush and now the Mountain West’s premier aerospace and aviation capital.',
    },
    milestones: [
      {
        year: 1858,
        title: { zh: '派克峰淘金潮催生落基山门户', en: 'Pikes Peak Gold Rush Founding' },
        detail: { zh: '南普拉特河畔帐篷营地迅速成长为落基山补给与铸币中心。', en: 'Gold seekers founded Denver along the South Platte at the foot of the Rockies.' },
      },
      {
        year: 1870,
        title: { zh: '丹佛太平洋铁路接入跨大陆干线', en: 'Denver Linked to Transcontinental Rail' },
        detail: { zh: '居民自筹修建支线接通夏延，奠定百年落基山商业霸主地位。', en: 'Civic rail link to Cheyenne prevented bypass and spurred a 7× 1870s boom.' },
      },
      {
        year: 1995,
        title: { zh: '丹佛国际机场启用', en: 'Denver International Airport Opens' },
        detail: { zh: '雪山帐篷屋顶化作美洲中西部航空与商业航天研发门户。', en: 'America’s largest airport by land area anchored Mountain West aviation & aerospace.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 24. SALT LAKE CITY
  // =========================================================================
  {
    id: 'salt_lake_city',
    name: { zh: '盐湖城', en: 'Salt Lake City' },
    state: 'UT',
    region: { zh: '大盆地与瓦萨奇山脉', en: 'Great Basin · Wasatch Front' },
    lat: 40.7608,
    lon: -111.891,
    foundedYear: 1847,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 6157, 8236, 12854,
      20768, 44843, 53531, 92777, 118110, 140267, 149934, 182121,
      189454, 175885, 163034, 159936, 181743, 186440, 199723, 217883,
    ]),
    primaryRole: 'frontier_gateway',
    rolesByEra: [
      { fromYear: 1847, toYear: 1890, role: 'frontier_gateway', label: { zh: '大盆地拓荒绿洲与金道钉门户', en: 'Great Basin Oasis & Golden Spike Hub' } },
      { fromYear: 1890, toYear: 1985, role: 'rail_hub', label: { zh: '西部十字路口铁路与铜矿中心', en: 'Crossroads of the West Rail & Mining' } },
      { fromYear: 1985, toYear: 2026, role: 'tech_ai', label: { zh: '“硅坡”计算机图形与软件走廊', en: '“Silicon Slopes” Graphics & Cloud Hub' } },
    ],
    summary: {
      zh: '1847 年先驱者在荒漠山麓开垦的网格绿洲，毗邻 1869 年普罗蒙特里金道钉合龙地，亦是现代计算机图形学摇篮。',
      en: 'Pioneer oasis beside the 1869 Promontory Golden Spike site, and birthplace of modern 3D computer graphics & “Silicon Slopes.”',
    },
    milestones: [
      {
        year: 1869,
        title: { zh: '毗邻普罗蒙特里金道钉合龙', en: 'Promontory Golden Spike Nearby' },
        detail: { zh: '跨大陆铁路在大盐湖北岸接轨，令盐湖城成为“西部十字路口”。', en: 'Transcontinental rail junction 75 miles north united East and West.' },
      },
      {
        year: 1969,
        title: { zh: '犹他大学接入阿帕网并奠基 3D 图形学', en: 'ARPANET Node #4 & 3D Graphics Cradle' },
        detail: { zh: '犹他茶壶、冯氏着色与皮克斯先驱皆出自瓦萨奇山麓实验室。', en: 'University of Utah became ARPANET’s 4th node and birthed modern 3D CGI.' },
      },
      {
        year: 2002,
        title: { zh: '冬奥会与“硅坡”科技走廊崛起', en: '2002 Winter Olympics & Silicon Slopes' },
        detail: { zh: '成为北美增长最强劲的企业软件与金融科技走廊之一。', en: 'Catalyzed light rail and the fast-growing Wasatch Front tech corridor.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 25. OMAHA
  // =========================================================================
  {
    id: 'omaha',
    name: { zh: '奥马哈', en: 'Omaha' },
    state: 'NE',
    region: { zh: '密苏里河大平原门户', en: 'Missouri River · Great Plains' },
    lat: 41.2565,
    lon: -95.9345,
    foundedYear: 1854,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 0, 1883, 16083,
      30518, 140452, 102555, 124096, 191601, 214006, 223844, 251117,
      301598, 347328, 314255, 335795, 390007, 408958, 486051, 489265,
    ]),
    primaryRole: 'rail_hub',
    rolesByEra: [
      { fromYear: 1854, toYear: 1950, role: 'rail_hub', label: { zh: '联合太平洋跨大陆铁路东端起点', en: 'Union Pacific Transcontinental Railhead' } },
      { fromYear: 1950, toYear: 2026, role: 'finance', label: { zh: '铁路总部、农业物流与价值投资之城', en: 'Rail HQ, Agribusiness & Finance Hub' } },
    ],
    summary: {
      zh: '林肯亲自钦定的 1869 跨大陆铁路东端起点，如今仍是联合太平洋铁路与伯克希尔金融总部所在。',
      en: 'Designated by Abraham Lincoln as the eastern terminus of the Transcontinental Railroad; today home to Union Pacific and global finance.',
    },
    milestones: [
      {
        year: 1863,
        title: { zh: '林肯钦定为跨大陆铁路起点', en: 'Chosen as Transcontinental Railhead' },
        detail: { zh: '联合太平洋铁路从密苏里河西岸动工，一举改变中部平原版图。', en: 'President Lincoln selected Omaha to launch Union Pacific westward.' },
      },
      {
        year: 1884,
        title: { zh: '联合畜牧交易场铸就肉联巨头', en: 'Union Stockyards Boom' },
        detail: { zh: '一度超越芝加哥成为全球最大畜牧与农产加工转运枢纽。', en: 'Made Omaha one of the world’s largest meatpacking and rail logistics hubs.' },
      },
      {
        year: 1965,
        title: { zh: '稳健金融与跨洲货运中枢', en: 'Heartland Finance & Freight Anchor' },
        detail: { zh: '连接 I-80 州际动脉与横贯北美干线铁路网的核心调度城。', en: 'Paired Berkshire Hathaway finance with Union Pacific’s 32,000-mile rail network.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 26. PHOENIX
  // =========================================================================
  {
    id: 'phoenix',
    name: { zh: '凤凰城', en: 'Phoenix' },
    state: 'AZ',
    region: { zh: '索诺兰沙漠太阳谷', en: 'Sonoran Desert · Valley of the Sun' },
    lat: 33.4484,
    lon: -112.074,
    foundedYear: 1868,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 0, 0, 240,
      1708, 3152, 5544, 11134, 29053, 48118, 65414, 106818,
      439170, 581562, 789704, 983403, 1321045, 1445632, 1608139, 1673164,
    ]),
    primaryRole: 'tech_ai',
    rolesByEra: [
      { fromYear: 1868, toYear: 1945, role: 'frontier_gateway', label: { zh: '古代运河重开与沙漠绿洲农垦', en: 'Reclaimed Canals & Desert Agriculture' } },
      { fromYear: 1945, toYear: 1995, role: 'aerospace', label: { zh: '空调与水利催生的阳光地带奇迹', en: 'Air-Conditioned Sunbelt & Aerospace Boom' } },
      { fromYear: 1995, toYear: 2026, role: 'tech_ai', label: { zh: '全美第五大城与先进晶圆半导体枢纽', en: '5th-Largest U.S. City & Semiconductor Hub' } },
    ],
    summary: {
      zh: '在古霍霍坎灌溉遗迹上浴火重生的沙漠奇迹，凭借水利、空调与阳光地带迁徙跃居全美第五大城与芯片制造重镇。',
      en: 'Risen atop ancient Hohokam canals; waterworks, air conditioning, and semiconductor fabs vaulted Phoenix to America’s 5th-largest city.',
    },
    milestones: [
      {
        year: 1911,
        title: { zh: '罗斯福水坝保障沙漠水源', en: 'Theodore Roosevelt Dam Completed' },
        detail: { zh: '盐河水利工程驯服旱涝，为太阳谷农业与城市扩张奠基。', en: 'Stabilized Salt River irrigation, enabling year-round desert growth.' },
      },
      {
        year: 1950,
        title: { zh: '空调普及与摩托罗拉点燃人口井喷', en: 'Air Conditioning & Electronics Boom' },
        detail: { zh: '1950–1960 十年人口暴涨四倍，成为战后阳光地带西迁标志。', en: 'Population quadrupled in the 1950s as aerospace and electronics arrived.' },
      },
      {
        year: 2024,
        title: { zh: '“硅漠”先进芯片晶圆集群成形', en: '“Silicon Desert” Chip Fab Corridor' },
        detail: { zh: '汇聚全美最密集的前沿半导体制造与沙漠光伏阵列。', en: 'Became America’s flagship domestic hub for leading-edge chip manufacturing.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 27. LAS VEGAS
  // =========================================================================
  {
    id: 'las_vegas',
    name: { zh: '拉斯维加斯', en: 'Las Vegas' },
    state: 'NV',
    region: { zh: '莫哈韦沙漠盆地', en: 'Mojave Desert Basin' },
    lat: 36.1699,
    lon: -115.1398,
    foundedYear: 1905,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 800, 2304, 5165, 8422, 24624,
      64405, 125787, 164674, 258295, 478434, 583756, 641903, 678922,
    ]),
    primaryRole: 'entertainment',
    rolesByEra: [
      { fromYear: 1905, toYear: 1935, role: 'rail_hub', label: { zh: '莫哈韦沙漠铁路加水站与胡佛大坝工地', en: 'Desert Rail Water-Stop & Hoover Dam' } },
      { fromYear: 1935, toYear: 2026, role: 'entertainment', label: { zh: '霓虹娱乐、会展旅游与沙漠光伏绿洲', en: 'Neon Entertainment, Conventions & Solar' } },
    ],
    summary: {
      zh: '1905 年仅作为蒸汽火车沙漠加水站拍卖建城，因 1936 年胡佛大坝廉价水电与战后公路文化化作全球霓虹灯海。',
      en: 'Auctioned in 1905 as a steam-rail water stop, transformed by 1936 Hoover Dam hydropower and highway culture into a desert metropolis.',
    },
    milestones: [
      {
        year: 1905,
        title: { zh: '圣佩德罗—盐湖城铁路拍卖建镇', en: 'Founded at Railroad Land Auction' },
        detail: { zh: '依托天然泉眼为穿越莫哈韦沙漠的蒸汽机车补水。', en: 'Desert artesian springs made Las Vegas a vital steam locomotive stop.' },
      },
      {
        year: 1936,
        title: { zh: '胡佛大坝竣工输送水电', en: 'Hoover Dam Powers the Desert' },
        detail: { zh: '巨型水电工程带来数万工人与充沛电力，点亮绵延数英里的霓虹大道。', en: 'Hydroelectricity and Lake Mead water unlocked explosive mid-century growth.' },
      },
      {
        year: 1990,
        title: { zh: '全球会展、演艺与太阳能电网转型', en: 'Global Convention & Clean-Grid Oasis' },
        detail: { zh: '全美增长最快的现代大都会之一，并大规模接入内华达沙漠光伏。', en: 'Became a global convention capital powered increasingly by Mojave solar arrays.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 28. FLAGSTAFF · WESTERN CROSSING (FLAGSHIP: western)
  // =========================================================================
  {
    id: 'flagstaff',
    name: { zh: '西部大通道 · 弗拉格斯塔夫', en: 'Flagstaff · Western Crossing' },
    state: 'AZ',
    region: { zh: '科罗拉多红岩高原 · 66 号公路', en: 'Colorado Plateau · Route 66' },
    lat: 35.1983,
    lon: -111.6513,
    foundedYear: 1876,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 963, 1271, 1633, 3186, 3891, 5080, 7663,
      18214, 26117, 34743, 45857, 52894, 65870, 76831, 78640,
    ]),
    primaryRole: 'frontier_gateway',
    rolesByEra: [
      { fromYear: 1848, toYear: 1882, role: 'frontier_gateway', label: { zh: '红岩大篷车古道与高原泉眼驿站', en: 'Red-Rock Wagon Trail & Oasis Relay' } },
      { fromYear: 1882, toYear: 1926, role: 'rail_hub', label: { zh: '跨洲铁道栈桥与洛厄尔天文观测地', en: 'Transcontinental Rail & Observatory' } },
      { fromYear: 1926, toYear: 2026, role: 'frontier_gateway', label: { zh: '66 号公路霓虹心脏与暗夜星空保护城', en: 'Route 66 Neon Icon & Dark-Sky Pioneer' } },
    ],
    summary: {
      zh: '矗立海拔 2,100 米红岩高原之上，浓缩了先驱大篷车、跨洲蒸汽铁路、1926 年 66 号公路、冥王星发现与现代清洁能源之路。',
      en: 'High on the red-rock Colorado Plateau, embodying wagon trails, transcontinental steam rail, Route 66 neon, Pluto’s discovery, and dark skies.',
    },
    milestones: [
      {
        year: 1882,
        title: { zh: '跨大陆西南铁路穿越红岩峡谷', en: 'Transcontinental Southwest Rail Arrives' },
        detail: { zh: '大西洋与太平洋铁路接通高原，蒸汽机车取代大篷车贯穿大西部。', en: 'Railroad arrival replaced overland wagons across the high Arizona plateau.' },
      },
      {
        year: 1926,
        title: { zh: '美国 66 号公路与 1930 年冥王星发现', en: 'Route 66 (1926) & Pluto Discovered (1930)' },
        detail: { zh: '既为 66 号公路霓虹地标，亦在洛厄尔天文台发现冥王星并训练阿波罗宇航员。', en: 'Iconic Route 66 stop where Lowell Observatory found Pluto and trained Apollo crews.' },
      },
      {
        year: 2001,
        title: { zh: '全球首个国际暗夜天空城市', en: 'World’s First International Dark Sky City' },
        detail: { zh: 'I-40 州际动脉、留存的 1955 霓虹老店与璀璨银河在此和谐共存。', en: 'Preserved historic Route 66 neon alongside I-40, renewables, and pristine starlight.' },
      },
    ],
    source: CENSUS_SOURCE,
    isFlagship: true,
    flagshipMapId: 'western',
  },

  // =========================================================================
  // 29. SEATTLE
  // =========================================================================
  {
    id: 'seattle',
    name: { zh: '西雅图', en: 'Seattle' },
    state: 'WA',
    region: { zh: '太平洋西北普吉特湾', en: 'Pacific Northwest · Puget Sound' },
    lat: 47.6062,
    lon: -122.3321,
    foundedYear: 1851,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 0, 188, 1107,
      3533, 42837, 80671, 237194, 315312, 365583, 368302, 467591,
      557087, 530831, 493846, 516259, 563374, 608660, 737015, 780995,
    ]),
    primaryRole: 'tech_ai',
    rolesByEra: [
      { fromYear: 1851, toYear: 1916, role: 'maritime_trade', label: { zh: '木材海港与克朗代克淘金补给门户', en: 'Timber Port & Klondike Gold Gateway' } },
      { fromYear: 1916, toYear: 1985, role: 'aerospace', label: { zh: '波音民航巨构与太平洋深水大港', en: 'Boeing Jetliner Era & Pacific Port' } },
      { fromYear: 1985, toYear: 2026, role: 'tech_ai', label: { zh: '个人软件、电商云计算与 AI 引擎', en: 'Software, Cloud Computing & AI Powerhouse' } },
    ],
    summary: {
      zh: '普吉特湾畔的翡翠之城，经历克朗代克淘金、波音喷气客机革命，最终演变为全球软件、云计算与 AI 重镇。',
      en: 'Emerald City on Puget Sound, leaping from Klondike gold and Boeing jetliners to global software, cloud, and AI leadership.',
    },
    milestones: [
      {
        year: 1897,
        title: { zh: '克朗代克淘金潮引爆十倍增长', en: 'Klondike Gold Rush Boom' },
        detail: { zh: '作为奔赴阿拉斯加的补给母港，20 年内人口从 4 万激增至 23.7 万。', en: 'Outfitting Yukon prospectors lifted Seattle from 42K to 237K in two decades.' },
      },
      {
        year: 1916,
        title: { zh: '波音创立开启喷气民航纪元', en: 'Boeing Launches Aviation Dynasty' },
        detail: { zh: '707 与 747 宽体客机从普吉特湾飞向全球，重塑人类跨洋出行。', en: 'Boeing’s 707 and 747 transformed global commercial aviation.' },
      },
      {
        year: 1994,
        title: { zh: '软件革命与全球云计算中心崛起', en: 'Software & Cloud Computing Capital' },
        detail: { zh: '微软、亚马逊与航天科技汇聚成北美最具活力的创新极之一。', en: 'Microsoft and Amazon anchored the world’s cloud infrastructure and AI economy.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 30. PORTLAND
  // =========================================================================
  {
    id: 'portland',
    name: { zh: '波特兰', en: 'Portland' },
    state: 'OR',
    region: { zh: '太平洋西北哥伦比亚河谷', en: 'Pacific Northwest · Columbia Basin' },
    lat: 45.5152,
    lon: -122.6784,
    foundedYear: 1845,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 821, 2874, 8293,
      17577, 46385, 90426, 207214, 258288, 301815, 305394, 373628,
      372676, 382619, 366383, 437319, 529121, 583776, 652503, 635749,
    ]),
    primaryRole: 'maritime_trade',
    rolesByEra: [
      { fromYear: 1845, toYear: 1935, role: 'maritime_trade', label: { zh: '俄勒冈古道终点与太平洋谷物木材港', en: 'Oregon Trail Terminus & Timber Port' } },
      { fromYear: 1935, toYear: 1975, role: 'steel_industrial', label: { zh: '哥伦比亚水电与二战自由轮造船基地', en: 'Columbia Hydro & Liberty Shipyards' } },
      { fromYear: 1975, toYear: 2026, role: 'tech_ai', label: { zh: '“硅林”芯片制造与绿色城市规划典范', en: '“Silicon Forest” Chips & Green Urbanism' } },
    ],
    summary: {
      zh: '1846 年俄勒冈领地并入后在威拉米特河畔兴起的西进终点港，依托清洁水电转型为“硅林”芯片与可持续都市标杆。',
      en: 'Oregon Trail terminus powered by Columbia River hydroelectricity, now home to the “Silicon Forest” chip corridor.',
    },
    milestones: [
      {
        year: 1845,
        title: { zh: '掷硬币命名与俄勒冈古道门户', en: 'Named by Coin Toss at Trail’s End' },
        detail: { zh: '成为太平洋西北首座深水内河海港与拓荒者定居重镇。', en: 'Served as the premier deep-water port for Oregon Trail settlers.' },
      },
      {
        year: 1938,
        title: { zh: '邦纳维尔水坝输电与二战造船奇迹', en: 'Bonneville Dam & Wartime Shipyards' },
        detail: { zh: '清洁水电支撑凯撒船厂创下数日建成一艘自由轮的工业传奇。', en: 'Hydropower drove Kaiser shipyards to build hundreds of Liberty ships.' },
      },
      {
        year: 1974,
        title: { zh: '英特尔落户孕育“硅林”半导体带', en: '“Silicon Forest” Semiconductor Hub' },
        detail: { zh: '半导体光刻研发与全美领先的城市增长边界规划享誉国际。', en: 'Intel’s Oregon fabs and urban growth boundary defined modern Portland.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 31. SAN FRANCISCO
  // =========================================================================
  {
    id: 'san_francisco',
    name: { zh: '旧金山', en: 'San Francisco' },
    state: 'CA',
    region: { zh: '加州金门湾区', en: 'California · Golden Gate Bay' },
    lat: 37.7749,
    lon: -122.4194,
    foundedYear: 1776,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 34776, 56802, 149473,
      233959, 298997, 342782, 416912, 506676, 634394, 634536, 775357,
      740316, 715674, 678974, 723959, 776733, 805235, 873965, 827526,
    ]),
    primaryRole: 'tech_ai',
    rolesByEra: [
      { fromYear: 1848, toYear: 1906, role: 'maritime_trade', label: { zh: '49 年淘金奇迹港与太平洋金融首府', en: '1849 Gold Rush Port & Pacific Finance' } },
      { fromYear: 1906, toYear: 1980, role: 'finance', label: { zh: '金门大桥跨洋门户与文化创新灯塔', en: 'Golden Gate Pacific Hub & Cultural Beacon' } },
      { fromYear: 1980, toYear: 2026, role: 'tech_ai', label: { zh: '全球软件、风险投资与前沿 AI 之都', en: 'Global Software, Venture & Frontier AI Capital' } },
    ],
    summary: {
      zh: '1849 年加州淘金潮一年间将其化作西岸大都会，1906 年震后浴火重生，1937 年金门大桥横空出世，今日领跑全球 AI 浪潮。',
      en: 'Gold Rush boomtown rebuilt after 1906, crowned by the 1937 Golden Gate Bridge, and now epicenter of frontier AI.',
    },
    milestones: [
      {
        year: 1849,
        title: { zh: '加州淘金潮与幽灵船海湾', en: '1849 Gold Rush Explosion' },
        detail: { zh: '数百艘帆船弃泊芳草湾，将不到千人的边陲小村瞬间推向国际海港。', en: 'Over 500 clipper ships filled Yerba Buena Cove, catapulting SF to Pacific prominence.' },
      },
      {
        year: 1937,
        title: { zh: '国际橙色金门大桥通车', en: 'Golden Gate Bridge Opens' },
        detail: { zh: '跨越太平洋雾海海峡，成为美国西海岸最具辨识度的工程雕塑。', en: 'Spanning the foggy strait in International Orange, defining the Pacific coast.' },
      },
      {
        year: 2023,
        title: { zh: '湾区跃升全球生成式 AI 策源地', en: 'Global Epicenter of Generative AI' },
        detail: { zh: '沿续从淘金到互联网的冒险基因，汇聚全球顶尖人工智能实验室。', en: 'Extended its frontier heritage from Gold Rush & Web to frontier AI research.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 32. SAN JOSE
  // =========================================================================
  {
    id: 'san_jose',
    name: { zh: '圣何塞 · 硅谷', en: 'San Jose · Silicon Valley' },
    state: 'CA',
    region: { zh: '圣克拉拉谷 · 硅谷', en: 'Santa Clara Valley · Silicon Valley' },
    lat: 37.3382,
    lon: -121.8863,
    foundedYear: 1777,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 3500, 4579, 9089,
      12567, 18060, 21500, 28946, 39642, 57651, 68457, 95280,
      204196, 445779, 629442, 782248, 894943, 945942, 1013240, 997368,
    ]),
    primaryRole: 'tech_ai',
    rolesByEra: [
      { fromYear: 1848, toYear: 1955, role: 'frontier_gateway', label: { zh: '加州首府与“心灵之谷”果园农业带', en: 'First CA Capital & “Valley of Heart’s Delight”' } },
      { fromYear: 1955, toYear: 2026, role: 'tech_ai', label: { zh: '全球“硅谷”微芯片、互联网与 AI 引擎', en: 'Capital of Silicon Valley · Chips, Web & AI' } },
    ],
    summary: {
      zh: '1950 年代前还是杏树飘香的农业果园谷，在仙童半导体、微处理器与个人电脑革命驱动下跃居百万人口“硅谷之都”。',
      en: 'Orchard valley transformed after 1956 by silicon transistors, microprocessors, and personal computers into a 1M-strong innovation engine.',
    },
    milestones: [
      {
        year: 1956,
        title: { zh: 'IBM 磁硬盘与晶体管落户圣克拉拉谷', en: 'Hard Drive & Silicon Transistors Arrive' },
        detail: { zh: 'IBM 圣何塞实验室发明硬盘，仙童八叛逆奠定现代芯片产业。', en: 'IBM’s RAMAC disk drive and Fairchild Semiconductor birthed Silicon Valley.' },
      },
      {
        year: 1971,
        title: { zh: '全球首颗商用微处理器（Intel 4004）', en: 'First Commercial Microprocessor (4004)' },
        detail: { zh: '紧随其后的 1976 车库个人电脑革命将算力带入亿万家庭。', en: 'Intel 4004 and the 1976 garage PC dawn reshaped modern civilization.' },
      },
      {
        year: 2020,
        title: { zh: '人口突破百万引领芯片与 AI 纪元', en: 'Tops 1 Million in the GPU & AI Era' },
        detail: { zh: '成为美国人均专利与算力基础设施密度最高的技术大都会。', en: 'Anchored GPU architecture, cloud systems, and frontier AI hardware.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 33. LOS ANGELES
  // =========================================================================
  {
    id: 'los_angeles',
    name: { zh: '洛杉矶', en: 'Los Angeles' },
    state: 'CA',
    region: { zh: '南加州太平洋湾', en: 'Southern California Bight' },
    lat: 34.0522,
    lon: -118.2437,
    foundedYear: 1781,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 1610, 4385, 5728,
      11183, 50395, 102479, 319198, 576673, 1238048, 1504277, 1970358,
      2479015, 2816061, 2966850, 3485398, 3694820, 3792621, 3898747, 3878704,
    ]),
    primaryRole: 'entertainment',
    rolesByEra: [
      { fromYear: 1848, toYear: 1913, role: 'frontier_gateway', label: { zh: '南加牧场铁路终点与柑橘港湾', en: 'Citrus Railhead & Pacific Harbor' } },
      { fromYear: 1913, toYear: 1975, role: 'entertainment', label: { zh: '好莱坞电影之都、航空航天与 66 号终点', en: 'Hollywood, Aerospace & Route 66 Terminus' } },
      { fromYear: 1975, toYear: 2026, role: 'entertainment', label: { zh: '全美第二大城、泛太平洋大港与航天文化极', en: '2nd-Largest U.S. City, Pacific Port & Space' } },
    ],
    summary: {
      zh: '1850 年仅 1,610 人的边陲小镇，凭 1913 输水道、好莱坞、航空工业与 66 号公路终点跃升全美第二大城市。',
      en: 'From 1,610 residents in 1850 to America’s second-largest city via the 1913 Aqueduct, Hollywood, aerospace, and Pacific trade.',
    },
    milestones: [
      {
        year: 1913,
        title: { zh: '洛杉矶引水渠竣工引爆百年巨变', en: 'Los Angeles Aqueduct Completed' },
        detail: { zh: '自内华达山脉引水 233 英里，同步迎来好莱坞制片黄金时代。', en: '233-mile aqueduct unlocked explosive growth alongside Hollywood cinema.' },
      },
      {
        year: 1936,
        title: { zh: '66 号公路抵达圣莫尼卡海滩与航空腾飞', en: 'Route 66 Terminus & Aerospace Surge' },
        detail: { zh: '道格拉斯、洛克希德与加州理工 JPL 令南加州成为全球航空航天重镇。', en: 'Became the western end of Route 66 and powerhouse of U.S. aviation & JPL.' },
      },
      {
        year: 1984,
        title: { zh: '跃居全美第二大城与泛太平洋物流总港', en: 'America’s #2 City & Pacific Gateway' },
        detail: { zh: '洛杉矶-长滩双港吞吐全美逾三成集装箱，联通环太平洋经济圈。', en: 'Surpassed Chicago as #2 U.S. city; San Pedro Bay ports anchor Pacific trade.' },
      },
    ],
    source: CENSUS_SOURCE,
  },

  // =========================================================================
  // 34. CAPE CANAVERAL · SPACE COAST (FLAGSHIP: canaveral)
  // =========================================================================
  {
    id: 'canaveral',
    name: { zh: '卡纳维拉尔角 · 航天海岸', en: 'Cape Canaveral · Space Coast' },
    state: 'FL',
    region: { zh: '佛罗里达大西洋航天海岸', en: 'Florida Atlantic Space Coast' },
    lat: 28.524,
    lon: -80.651,
    foundedYear: 1868,
    popByYear: buildPopRecord([
      0, 0, 0, 0, 0, 0, 0, 0, 1216,
      1478, 3401, 5158, 4717, 8505, 13283, 16142, 23653,
      111435, 230006, 272959, 398978, 476230, 543376, 606612, 658447,
    ]),
    primaryRole: 'aerospace',
    rolesByEra: [
      { fromYear: 1868, toYear: 1950, role: 'colonial_port', label: { zh: '1868 铸铁灯塔沙丘与柑橘海岸', en: '1868 Cast-Iron Lighthouse & Barrier Dunes' } },
      { fromYear: 1950, toYear: 2011, role: 'aerospace', label: { zh: '阿波罗登月与航天飞机发射圣殿', en: 'Apollo Moonshot & Space Shuttle Port' } },
      { fromYear: 2011, toYear: 2026, role: 'aerospace', label: { zh: '可回收火箭垂直着陆与阿尔忒弥斯母港', en: 'Reusable Rockets & Artemis Deep-Space Port' } },
    ],
    summary: {
      zh: '1868 年铸铁灯塔屹立至今，1950–1970 年航天竞赛令布里瓦德太空海岸人口暴增十倍，是人类迈向月球与深空的门户。',
      en: 'Anchored by its 1868 striped lighthouse, Brevard’s Space Coast surged 10× from 1950 to 1970—America’s gateway to the Moon and orbit.',
    },
    milestones: [
      {
        year: 1950,
        title: { zh: 'Bumper 8 首枚火箭在 3 号台升空', en: 'Bumper 8 First Cape Launch (July 24, 1950)' },
        detail: { zh: '荒野沙丘迎来美国首个两级液体火箭发射，开启太空时代。', en: 'Two-stage rocket lifted off from Pad 3, inaugurating America’s eastern spaceport.' },
      },
      {
        year: 1969,
        title: { zh: '阿波罗 11 号土星五号从 LC-39A 登月', en: 'Apollo 11 Saturn V Launch (July 16, 1969)' },
        detail: { zh: '363 英尺巨型火箭携带人类首次飞赴月球，航天海岸人口激增至 23 万。', en: 'Saturn V thundered off LC-39A for the Moon as Space Coast population hit 230K.' },
      },
      {
        year: 2015,
        title: { zh: '轨道火箭首次于 LZ-1 垂直反推回收', en: 'First Orbital Booster Vertical Landing' },
        detail: { zh: '百年灯塔光芒下开启高频商业可回收航天与阿尔忒弥斯重返月球征程。', en: 'Propulsive landing beside the 1868 lighthouse opened the reusable-spaceflight era.' },
      },
    ],
    source: 'U.S. Census Bureau Brevard County (Space Coast) 1870–2020 & 2025 PEP; NASA History',
    isFlagship: true,
    flagshipMapId: 'canaveral',
  },
];

/** Convenience alias matching common import conventions */
export const US_CITIES: CityRecord[] = US_CITIES_DATA;

const CITY_BY_ID: Record<string, CityRecord> = US_CITIES_DATA.reduce(
  (acc, city) => {
    acc[city.id] = city;
    return acc;
  },
  {} as Record<string, CityRecord>
);

export function getCityById(id: string): CityRecord | undefined {
  return CITY_BY_ID[id];
}

export function getFlagshipCity(mapId: MicroMapId): CityRecord {
  const found = US_CITIES_DATA.find((c) => c.isFlagship && c.flagshipMapId === mapId);
  return found ?? US_CITIES_DATA[0];
}

/**
 * Smoothly interpolates a city's verified Census population at any scrubbed year (1776..2026).
 * Returns 0 before the city's founding or first U.S. territorial entry.
 */
export function interpolateCityPopulation(city: CityRecord, year: number): number {
  const years = CITY_POP_YEARS;
  if (year < 1790) {
    const p1790 = city.popByYear[1790] ?? 0;
    if (p1790 === 0 || year < city.foundedYear) return 0;
    // Gentle colonial growth slope from 1776 (~68% of 1790) to 1790
    const f = Math.max(0, Math.min(1, (year - 1776) / 14));
    return Math.round(p1790 * (0.68 + 0.32 * f));
  }

  const lastYear = years[years.length - 1];
  if (year >= lastYear) {
    const prevYear = years[years.length - 2];
    const pLast = city.popByYear[lastYear] ?? 0;
    const pPrev = city.popByYear[prevYear] ?? pLast;
    const annualDelta = (pLast - pPrev) / (lastYear - prevYear);
    return Math.max(0, Math.round(pLast + annualDelta * Math.min(2, year - lastYear)));
  }

  for (let i = 0; i < years.length - 1; i++) {
    const y0 = years[i];
    const y1 = years[i + 1];
    if (year >= y0 && year <= y1) {
      const p0 = city.popByYear[y0] ?? 0;
      const p1 = city.popByYear[y1] ?? 0;
      if (p0 === 0 && p1 === 0) return 0;
      if (p0 === 0 && year < city.foundedYear) return 0;
      const f = (year - y0) / (y1 - y0);
      return Math.round(p0 + (p1 - p0) * f);
    }
  }
  return city.popByYear[lastYear] ?? 0;
}

/**
 * Returns the city's active economic role span at the scrubbed historical year.
 */
export function getCityRoleAtYear(city: CityRecord, year: number): CityRoleSpan {
  for (const span of city.rolesByEra) {
    if (year >= span.fromYear && year <= span.toYear) {
      return span;
    }
  }
  return year < city.rolesByEra[0].fromYear
    ? city.rolesByEra[0]
    : city.rolesByEra[city.rolesByEra.length - 1];
}

/**
 * Computes a city's peak recorded Census population and year.
 */
export function getCityPeakPopulation(city: CityRecord): { year: number; population: number } {
  let bestYear = 2020;
  let bestPop = 0;
  for (const y of CITY_POP_YEARS) {
    const p = city.popByYear[y] ?? 0;
    if (p > bestPop) {
      bestPop = p;
      bestYear = y;
    }
  }
  return { year: bestYear, population: bestPop };
}
