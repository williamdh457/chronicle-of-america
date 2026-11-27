import type { ArteryDef, BilingualText, MapId, MigrationFlowDef } from '../core/contracts';

/**
 * Chronological U.S. National Arteries (1776–2026) & Historical Migration Flows.
 * Every waypoint uses exact geographic (lat, lon) coordinates projected via
 * latLonToAtlasXZ() from usReliefData.ts so splines lock accurately onto coasts,
 * mountain passes, rivers, and historic junctions.
 */

export const US_ARTERIES: ArteryDef[] = [
  {
    id: 'atlantic_maritime',
    type: 'sea',
    startYear: 1776,
    peakYear: 1840,
    name: { zh: '大西洋殖民海岸航道', en: 'Atlantic Coastal Maritime Corridor' },
    statNote: {
      zh: '1776–1840 年连接波士顿、纽约、费城、查尔斯顿与新奥尔良的远洋生命线',
      en: 'Colonial coastal lifeline linking Boston, New York, Philadelphia, Charleston & New Orleans',
    },
    colorHex: '#63B4D1',
    waypointsLatLon: [
      [42.36, -71.06], // Boston
      [41.25, -70.40], // Offshore Cape Cod
      [40.52, -73.85], // NY Harbor entrance
      [40.71, -74.01], // New York
      [39.20, -74.55], // Jersey Shore
      [38.75, -75.05], // Delaware Bay
      [37.00, -75.80], // Chesapeake Mouth
      [35.22, -75.40], // Cape Hatteras
      [32.78, -79.93], // Charleston
      [31.95, -80.75], // Savannah Coast
      [28.46, -80.53], // Cape Canaveral
      [25.76, -80.19], // Miami
      [24.95, -81.80], // Florida Straits
      [28.95, -89.30], // Mississippi Delta
      [29.95, -90.07], // New Orleans
    ],
    source: 'Library of Congress Maritime Charts; U.S. Census Historical Statistics',
  },
  {
    id: 'mississippi_steamboat',
    type: 'canal',
    startYear: 1811,
    peakYear: 1860,
    name: { zh: '密西西比与俄亥俄汽船水道', en: 'Mississippi & Ohio Steamboat Spine' },
    statNote: {
      zh: '1811 年首艘汽船“新奥尔良号”下水，将中西部内陆谷物与棉花接入墨西哥湾',
      en: 'First steamboat New Orleans (1811) unlocked 2,300+ miles of interior river commerce',
    },
    colorHex: '#4E9EB3',
    waypointsLatLon: [
      [40.44, -80.00], // Pittsburgh
      [39.10, -84.51], // Cincinnati
      [38.25, -85.76], // Louisville
      [37.00, -89.18], // Cairo Confluence
      [38.63, -90.20], // St. Louis
      [37.00, -89.18], // Cairo Confluence
      [35.15, -90.05], // Memphis
      [32.35, -90.88], // Vicksburg
      [29.95, -90.07], // New Orleans
    ],
    source: 'U.S. Army Corps of Engineers; NPS Mississippi National River Archive',
  },
  {
    id: 'erie_canal',
    type: 'canal',
    startYear: 1825,
    peakYear: 1855,
    name: { zh: '伊利运河（363 英里）', en: 'Erie Canal (363 Miles)' },
    statNote: {
      zh: '1825 年通航，运费骤降 90%，将五大湖与大西洋贯通并奠定纽约金融与港口霸权',
      en: 'Opened Oct 1825 (363 mi); cut freight costs by ~90% and vaulted New York to #1 U.S. port',
    },
    colorHex: '#73C9C2',
    waypointsLatLon: [
      [40.71, -74.01], // New York City
      [41.70, -73.92], // Poughkeepsie / Hudson
      [42.65, -73.76], // Albany
      [43.10, -75.23], // Utica
      [43.05, -76.15], // Syracuse
      [43.16, -77.61], // Rochester
      [42.89, -78.88], // Buffalo (Lake Erie)
    ],
    specialMarker: {
      lat: 42.89,
      lon: -78.88,
      year: 1825,
      label: { zh: '伊利运河西端 · 布法罗 (1825)', en: 'Erie Canal Terminus · Buffalo (1825)' },
    },
    source: 'New York State Canal Corporation Historical Archive; NPS',
  },
  {
    id: 'oregon_california_trail',
    type: 'highway',
    startYear: 1843,
    peakYear: 1869,
    name: { zh: '俄勒冈与加州西进大篷车古道', en: 'Oregon & California Pioneer Trails' },
    statNote: {
      zh: '1843–1869 年逾 40 万先驱乘大篷车穿越普拉特河谷与南山口奔赴太平洋海岸',
      en: 'Over 400,000 emigrants crossed 2,170 miles from Missouri via South Pass to Oregon & California',
    },
    colorHex: '#D8A35D',
    waypointsLatLon: [
      [39.10, -94.58], // Independence / Kansas City
      [40.70, -99.08], // Fort Kearny, NE
      [41.84, -103.67], // Scotts Bluff, NE
      [42.20, -104.55], // Fort Laramie, WY
      [42.37, -108.91], // South Pass, WY
      [42.87, -112.45], // Fort Hall, ID
      [43.62, -116.21], // Boise
      [45.52, -122.68], // Oregon City / Portland
    ],
    source: 'National Park Service National Historic Trails',
  },
  {
    id: 'eastern_rail_trunk',
    type: 'rail',
    startYear: 1850,
    peakYear: 1916,
    name: { zh: '东部与中西部铁路干网', en: 'Eastern & Midwest Rail Trunk' },
    statNote: {
      zh: '1850 年全美铁路 9,021 英里，至 1860 年飙升至 30,626 英里，联结东岸与芝加哥',
      en: 'U.S. rail expanded from 9,021 mi (1850) to 30,626 mi (1860), binding Atlantic ports to Chicago',
    },
    colorHex: '#E8A849',
    waypointsLatLon: [
      [42.36, -71.06], // Boston
      [40.71, -74.01], // New York
      [39.95, -75.17], // Philadelphia
      [39.29, -76.61], // Baltimore
      [38.91, -77.04], // Washington DC
      [40.44, -80.00], // Pittsburgh
      [41.50, -81.69], // Cleveland
      [42.33, -83.05], // Detroit
      [41.88, -87.63], // Chicago
      [38.63, -90.20], // St. Louis
    ],
    source: 'Bureau of Transportation Statistics (BTS); Association of American Railroads',
  },
  {
    id: 'transcontinental_railroad',
    type: 'rail',
    startYear: 1869,
    peakYear: 1916,
    name: { zh: '首条跨大陆铁路（1,912 英里）', en: 'First Transcontinental Railroad (1869)' },
    statNote: {
      zh: '1869 年 5 月 10 日犹他州普罗蒙特里敲下金道钉，横跨美洲大陆从半年缩至 7 天',
      en: 'Golden Spike driven May 10, 1869 at Promontory Summit; cut cross-country travel from 6 months to 7 days',
    },
    colorHex: '#F5BD52',
    waypointsLatLon: [
      [41.88, -87.63], // Chicago link
      [41.26, -95.93], // Omaha, NE
      [41.14, -100.76], // North Platte, NE
      [41.14, -104.82], // Cheyenne, WY
      [41.59, -109.22], // Rock Springs, WY
      [41.22, -111.97], // Ogden, UT
      [41.62, -112.55], // Promontory Summit, UT (Golden Spike!)
      [40.83, -115.76], // Elko, NV
      [39.53, -119.81], // Reno, NV
      [38.58, -121.49], // Sacramento, CA
      [37.77, -122.42], // San Francisco Bay
    ],
    specialMarker: {
      lat: 41.6186,
      lon: -112.5475,
      year: 1869,
      label: { zh: '普罗蒙特里金道钉 (1869.5.10)', en: 'Promontory Golden Spike (May 10, 1869)' },
    },
    source: 'NPS Golden Spike National Historical Park; BTS Historical Rail Mileage',
  },
  {
    id: 'southwest_atsf_rail',
    type: 'rail',
    startYear: 1882,
    peakYear: 1945,
    name: { zh: '西南圣菲铁路干线', en: 'Atchison, Topeka & Santa Fe Southwest Line' },
    statNote: {
      zh: '1882 年穿越科罗拉多高原与弗拉格斯塔夫红岩峡谷，将芝加哥与南加州连成一体',
      en: 'Crossed the Colorado Plateau and Flagstaff canyons in 1882, linking Chicago to Los Angeles',
    },
    colorHex: '#DF8B49',
    waypointsLatLon: [
      [39.10, -94.58], // Kansas City
      [37.75, -100.02], // Dodge City
      [35.69, -105.94], // Santa Fe / Lamy
      [35.08, -106.65], // Albuquerque
      [35.20, -111.65], // Flagstaff (Western Crossing)
      [34.85, -114.61], // Needles
      [34.90, -117.02], // Barstow
      [34.05, -118.24], // Los Angeles
    ],
    source: 'Library of Congress Railroad Maps; Arizona Historical Society',
  },
  {
    id: 'us_route_66',
    type: 'highway',
    startYear: 1926,
    peakYear: 1965,
    name: { zh: '美国 66 号公路 · 母亲之路（2,448 英里）', en: 'U.S. Route 66 · The Mother Road (2,448 mi)' },
    statNote: {
      zh: '1926 年 11 月 11 日命名，从芝加哥斜穿中部大平原与红岩沙漠直抵加州圣莫尼卡',
      en: 'Commissioned Nov 11, 1926 (2,448 mi), icon of Dust Bowl migration and postwar car culture',
    },
    colorHex: '#E06C54',
    waypointsLatLon: [
      [41.88, -87.63], // Chicago
      [39.80, -89.64], // Springfield, IL
      [38.63, -90.20], // St. Louis
      [37.21, -93.29], // Springfield, MO
      [36.15, -95.99], // Tulsa, OK
      [35.47, -97.52], // Oklahoma City
      [35.22, -101.83], // Amarillo, TX
      [35.17, -103.72], // Tucumcari, NM
      [35.08, -106.65], // Albuquerque, NM
      [35.20, -111.65], // Flagstaff, AZ (Western Crossing)
      [35.19, -114.05], // Kingman, AZ
      [34.90, -117.02], // Barstow, CA
      [34.01, -118.49], // Santa Monica Pier, LA
    ],
    specialMarker: {
      lat: 35.1983,
      lon: -111.6513,
      year: 1926,
      label: { zh: '66 号公路红岩高地 · 弗拉格斯塔夫', en: 'Route 66 High Desert · Flagstaff' },
    },
    source: 'FHWA Federal Highway Administration; NPS Route 66 Corridor Preservation',
  },
  {
    id: 'interstate_95',
    type: 'highway',
    startYear: 1956,
    peakYear: 2026,
    name: { zh: '州际公路 I-95 东海岸脊柱', en: 'Interstate 95 Atlantic Spine (1956)' },
    statNote: {
      zh: '1956 年《联邦援助公路法案》启动 48,756 英里州际路网，I-95 纵贯美东都市带',
      en: '1,908-mile Atlantic spine of the 1956 Dwight D. Eisenhower Interstate System',
    },
    colorHex: '#D8824B',
    waypointsLatLon: [
      [44.80, -68.77], // Bangor, ME
      [42.36, -71.06], // Boston
      [40.71, -74.01], // New York
      [39.95, -75.17], // Philadelphia
      [39.29, -76.61], // Baltimore
      [38.91, -77.04], // Washington DC
      [37.54, -77.44], // Richmond
      [32.78, -79.93], // Charleston corridor
      [30.33, -81.66], // Jacksonville
      [28.46, -80.53], // Cape Canaveral
      [25.76, -80.19], // Miami
    ],
    source: 'Federal Highway Administration (FHWA) Interstate Route Log',
  },
  {
    id: 'interstate_80_90',
    type: 'highway',
    startYear: 1956,
    peakYear: 2026,
    name: { zh: '州际公路 I-80 / I-90 北部跨洲大动脉', en: 'Interstate 80 / 90 Transcontinental Spine' },
    statNote: {
      zh: '自纽约穿越中西部工业带、落基山脉与内华达沙漠直达旧金山与西雅图',
      en: '2,900-mile northern coast-to-coast freight spine linking New York, Chicago, Salt Lake & SF',
    },
    colorHex: '#E09555',
    waypointsLatLon: [
      [40.71, -74.01], // New York
      [41.50, -81.69], // Cleveland
      [41.88, -87.63], // Chicago
      [41.26, -95.93], // Omaha
      [41.14, -104.82], // Cheyenne
      [40.76, -111.89], // Salt Lake City
      [39.53, -119.81], // Reno
      [37.77, -122.42], // San Francisco
    ],
    source: 'Federal Highway Administration (FHWA)',
  },
  {
    id: 'interstate_10_5',
    type: 'highway',
    startYear: 1958,
    peakYear: 2026,
    name: { zh: '州际公路 I-10 阳光地带与 I-5 太平洋走廊', en: 'Interstate 10 Sunbelt & I-5 Pacific Corridor' },
    statNote: {
      zh: '串联佛罗里达、新奥尔良、休斯顿、凤凰城至洛杉矶并北上硅谷、波特兰与西雅图',
      en: 'Binds the southern Sunbelt from Florida & Texas to Los Angeles and up the Pacific Coast to Seattle',
    },
    colorHex: '#D88B57',
    waypointsLatLon: [
      [30.33, -81.66], // Jacksonville
      [29.95, -90.07], // New Orleans
      [29.76, -95.37], // Houston
      [29.42, -98.49], // San Antonio
      [31.76, -106.49], // El Paso
      [33.45, -112.07], // Phoenix
      [34.05, -118.24], // Los Angeles
      [37.34, -121.89], // San Jose
      [37.77, -122.42], // San Francisco
      [45.52, -122.68], // Portland
      [47.61, -122.33], // Seattle
    ],
    source: 'Federal Highway Administration (FHWA)',
  },
  {
    id: 'apollo_aerospace_corridor',
    type: 'air_space',
    startYear: 1961,
    peakYear: 2026,
    name: { zh: '阿波罗与现代航天走廊', en: 'Apollo & Reusable Aerospace Corridor' },
    statNote: {
      zh: '连接卡纳维拉尔角发射场、亨茨维尔推进中心、休斯顿任务控制与加州 JPL/硅谷',
      en: 'Links Cape Canaveral launch pads, Huntsville propulsion, Houston Mission Control & JPL/Silicon Valley',
    },
    colorHex: '#7BC8F6',
    waypointsLatLon: [
      [28.46, -80.53], // Cape Canaveral (KSC)
      [34.73, -86.59], // Huntsville, AL (Marshall)
      [29.95, -90.07], // New Orleans (Michoud)
      [29.76, -95.37], // Houston (JSC)
      [34.15, -118.14], // Pasadena (JPL)
      [37.34, -121.89], // Silicon Valley (Ames)
    ],
    specialMarker: {
      lat: 28.4558,
      lon: -80.5278,
      year: 1969,
      label: { zh: '肯尼迪航天中心 LC-39A (1969)', en: 'Kennedy Space Center LC-39A (1969)' },
    },
    source: 'NASA History Division; FAA Office of Commercial Space Transportation',
  },
  {
    id: 'modern_air_fiber_spine',
    type: 'air_space',
    startYear: 1978,
    peakYear: 2026,
    name: { zh: '现代跨洲航空与光缆创新弧线', en: 'Transcontinental Aviation & Fiber-AI Spine' },
    statNote: {
      zh: '1978 年航空放松管制与互联网骨干网将全美金融、科研、云算力与商业航天实时互联',
      en: 'Post-1978 jet & fiber-optic backbone connecting NYC, DC, Chicago, Denver, Seattle & Silicon Valley',
    },
    colorHex: '#93D9FF',
    waypointsLatLon: [
      [40.71, -74.01], // New York
      [38.91, -77.04], // Washington DC
      [33.75, -84.39], // Atlanta
      [32.78, -96.80], // Dallas
      [30.27, -97.74], // Austin
      [39.74, -104.99], // Denver
      [37.34, -121.89], // San Jose / Silicon Valley
      [47.61, -122.33], // Seattle
    ],
    source: 'FAA Air Traffic Organization; BTS Domestic Aviation Data',
  },
];

// ---------------------------------------------------------------------------
// Lens 5: Major Historical Immigration & Internal Migration Flows (1776–2026)
// ---------------------------------------------------------------------------

export const MIGRATION_FLOWS: MigrationFlowDef[] = [
  {
    id: 'atlantic_ellis_island',
    startYear: 1840,
    endYear: 1924,
    name: { zh: '大西洋欧洲移民潮（埃利斯岛）', en: 'Atlantic European Wave (Ellis Island)' },
    description: {
      zh: '1892–1954 年超过 1,200 万欧洲移民经纽约埃利斯岛登岸，涌入东北与五大湖工业城市。',
      en: 'Over 12 million European immigrants passed through Ellis Island (1892–1954) into Northeastern and Midwest cities.',
    },
    volumeNote: { zh: '1,200 万+ 经埃利斯岛入境', en: '12M+ via Ellis Island' },
    colorHex: '#F2C166',
    waypointsLatLon: [
      [40.50, -68.20], // Atlantic approach
      [40.71, -74.01], // New York / Ellis Island
      [40.44, -80.00], // Pittsburgh
      [41.50, -81.69], // Cleveland
      [41.88, -87.63], // Chicago
      [44.98, -93.27], // Minneapolis
    ],
    source: 'NPS Ellis Island National Museum of Immigration; U.S. Census',
  },
  {
    id: 'westward_pioneer_wave',
    startYear: 1803,
    endYear: 1890,
    name: { zh: '西进拓荒与淘金潮', en: 'Westward Pioneer & Gold Rush Wave' },
    description: {
      zh: '路易斯安那购地与 1849 年加州淘金潮推动百万移民越过密西西比河与落基山脉定居西部。',
      en: 'Louisiana Purchase, Homestead Act (1862), and 1849 Gold Rush propelled settlers to the Pacific.',
    },
    volumeNote: { zh: '逾 40 万穿越俄勒冈/加州古道', en: '400K+ overland trail pioneers' },
    colorHex: '#E09A52',
    waypointsLatLon: [
      [38.63, -90.20], // St. Louis
      [39.10, -94.58], // Kansas City / Independence
      [41.26, -95.93], // Omaha
      [41.14, -104.82], // Cheyenne
      [40.76, -111.89], // Salt Lake City
      [37.77, -122.42], // San Francisco
    ],
    source: 'U.S. Census Bureau; NPS National Historic Trails',
  },
  {
    id: 'pacific_angel_island',
    startYear: 1849,
    endYear: 2026,
    name: { zh: '太平洋亚裔移民与科创浪潮（天使岛）', en: 'Pacific Rim & Angel Island Wave' },
    description: {
      zh: '从 1849 年华人筑路先驱与天使岛登岸，到 1965 年移民法改革后的亚太工程师与学者浪潮。',
      en: 'From 1849 goldfields & transcontinental rail builders through Angel Island to post-1965 Pacific innovation.',
    },
    volumeNote: { zh: '筑造跨大陆铁路西段主力 · 现代西岸多元引擎', en: 'Built western rail · Modern Pacific Rim engine' },
    colorHex: '#5CC4CE',
    waypointsLatLon: [
      [37.40, -125.00], // Pacific approach
      [37.77, -122.42], // San Francisco / Angel Island
      [37.34, -121.89], // San Jose / Silicon Valley
      [34.05, -118.24], // Los Angeles
      [47.61, -122.33], // Seattle
    ],
    source: 'California State Parks Angel Island Immigration Station; U.S. Census',
  },
  {
    id: 'great_migration_north',
    startYear: 1916,
    endYear: 1970,
    name: { zh: '非裔美国人大迁徙（南向北）', en: 'The Great Migration (South to North & West)' },
    description: {
      zh: '1916–1970 年约 600 万非裔美国人离开南方农村迁往芝加哥、底特律、纽约与洛杉矶，重塑美国爵士与城市文化。',
      en: 'Roughly 6 million Black Americans moved from the rural South to Northern and Western cities, reshaping U.S. culture and industry.',
    },
    volumeNote: { zh: '约 600 万人北上与西迁', en: '~6 million migrants (1916–1970)' },
    colorHex: '#D87595',
    waypointsLatLon: [
      [29.95, -90.07], // New Orleans / Deep South
      [33.75, -84.39], // Atlanta
      [35.15, -90.05], // Memphis
      [38.63, -90.20], // St. Louis
      [41.88, -87.63], // Chicago
      [42.33, -83.05], // Detroit
      [40.71, -74.01], // New York (Harlem)
    ],
    source: 'U.S. Census Bureau; Smithsonian National Museum of African American History & Culture',
  },
  {
    id: 'dust_bowl_route66',
    startYear: 1930,
    endYear: 1941,
    name: { zh: '大平原沙尘暴西迁（沿 66 号公路）', en: 'Dust Bowl Migration Along Route 66' },
    description: {
      zh: '1930 年代特大干旱迫使约 250 万俄克拉荷马与得州大平原农户沿 66 号公路西赴加州寻求新生。',
      en: '1930s Great Plains drought displaced ~2.5 million people, driving iconic families west along Route 66 to California.',
    },
    volumeNote: { zh: '约 250 万人迁离大平原', en: '~2.5 million Plains migrants' },
    colorHex: '#C96F4A',
    waypointsLatLon: [
      [35.47, -97.52], // Oklahoma City
      [35.22, -101.83], // Amarillo
      [35.08, -106.65], // Albuquerque
      [35.20, -111.65], // Flagstaff
      [34.05, -118.24], // Los Angeles / Central Valley
    ],
    source: 'Library of Congress FSA Archive; U.S. Census 1940',
  },
  {
    id: 'sunbelt_tech_shift',
    startYear: 1970,
    endYear: 2026,
    name: { zh: '阳光地带与科技走廊南迁潮', en: 'Sunbelt, Aerospace & Tech Corridor Shift' },
    description: {
      zh: '空调普及、州际公路与高新产业推动人口从铁锈带转向得州三角、佛罗里达、亚利桑那与太平洋科技枢纽。',
      en: 'Interstate mobility, air conditioning, aerospace, and tech pulled growth from the Rust Belt to Texas, Florida, Arizona & Pacific hubs.',
    },
    volumeNote: { zh: '南方与西部占 1970 年来近八成人口增量', en: '~80% of post-1970 U.S. growth in South & West' },
    colorHex: '#82B5FF',
    waypointsLatLon: [
      [41.88, -87.63], // Chicago / Midwest
      [40.44, -80.00], // Pittsburgh / Rust Belt
      [33.75, -84.39], // Atlanta
      [28.46, -80.53], // Florida / Space Coast
      [32.78, -96.80], // Dallas
      [30.27, -97.74], // Austin
      [33.45, -112.07], // Phoenix
    ],
    source: 'U.S. Census Bureau State-to-State Migration Flows (1970–2025)',
  },
];

// ---------------------------------------------------------------------------
// Helpers for MacroUSAtlasScene & SceneTransitionDirector Artery Flights
// ---------------------------------------------------------------------------

export function getActiveArteriesForYear(year: number): ArteryDef[] {
  return US_ARTERIES.filter((a) => year >= a.startYear - 2);
}

const FLAGSHIP_LATLON: Record<Exclude<MapId, 'atlas'>, [number, number]> = {
  nyc: [40.7128, -74.006],
  dc: [38.9072, -77.0369],
  western: [35.1983, -111.6513],
  canaveral: [28.524, -80.651],
};

/**
 * Returns historically authentic geographic waypoints for parabolic map-hop flights
 * between any two flagship micro-dioramas (or from the Grand Atlas centroid).
 */
export function getCorridorBetweenMaps(
  fromMap: MapId,
  toMap: MapId,
  year: number
): { name: BilingualText; waypointsLatLon: Array<[number, number]>; type: ArteryDef['type'] } {
  if (fromMap === 'atlas' || toMap === 'atlas' || fromMap === toMap) {
    const end = toMap === 'atlas' ? ([39.0, -96.5] as [number, number]) : FLAGSHIP_LATLON[toMap];
    const start = fromMap === 'atlas' ? ([39.0, -96.5] as [number, number]) : FLAGSHIP_LATLON[fromMap];
    return {
      name: { zh: '大陆全景俯冲航道', en: 'Continental Overview Descent' },
      waypointsLatLon: [start, end],
      type: 'air_space',
    };
  }

  const pair = `${fromMap}->${toMap}`;
  if (pair === 'nyc->dc' || pair === 'dc->nyc') {
    const pts: Array<[number, number]> = [
      FLAGSHIP_LATLON.nyc,
      [39.95, -75.17], // Philadelphia
      [39.29, -76.61], // Baltimore
      FLAGSHIP_LATLON.dc,
    ];
    return {
      name:
        year < 1850
          ? { zh: '大西洋邮政大道与切萨皮克航线', en: 'Boston Post Road & Chesapeake Corridor' }
          : { zh: '东北走廊铁路与 I-95 脊柱', en: 'Northeast Corridor Rail & I-95 Spine' },
      waypointsLatLon: pair === 'nyc->dc' ? pts : [...pts].reverse(),
      type: year < 1850 ? 'sea' : year < 1956 ? 'rail' : 'highway',
    };
  }

  if (pair === 'nyc->western' || pair === 'western->nyc') {
    const pts: Array<[number, number]> =
      year < 1865
        ? [FLAGSHIP_LATLON.nyc, [42.89, -78.88], [41.88, -87.63], [38.63, -90.2], [35.08, -106.65], FLAGSHIP_LATLON.western]
        : year < 1926
          ? [FLAGSHIP_LATLON.nyc, [40.44, -80.0], [41.88, -87.63], [41.26, -95.93], [41.62, -112.55], FLAGSHIP_LATLON.western]
          : [FLAGSHIP_LATLON.nyc, [41.88, -87.63], [38.63, -90.2], [35.47, -97.52], [35.08, -106.65], FLAGSHIP_LATLON.western];
    return {
      name:
        year < 1865
          ? { zh: '伊利运河与西进先驱古道', en: 'Erie Canal & Western Pioneer Trail' }
          : year < 1926
            ? { zh: '1869 跨大陆铁路 · 普罗蒙特里金道钉线', en: '1869 Transcontinental Railroad · Golden Spike' }
            : { zh: '美国 66 号公路 · 母亲之路', en: 'U.S. Route 66 · The Mother Road' },
      waypointsLatLon: pair === 'nyc->western' ? pts : [...pts].reverse(),
      type: year < 1865 ? 'canal' : year < 1926 ? 'rail' : 'highway',
    };
  }

  if (pair === 'dc->western' || pair === 'western->dc') {
    const pts: Array<[number, number]> = [
      FLAGSHIP_LATLON.dc,
      [39.1, -84.51], // Cincinnati
      [38.63, -90.2], // St. Louis
      [39.1, -94.58], // Kansas City
      [35.08, -106.65], // Albuquerque
      FLAGSHIP_LATLON.western,
    ];
    return {
      name:
        year < 1926
          ? { zh: '波托马克—密苏里—跨大陆铁道干线', en: 'Potomac–Missouri Transcontinental Rail Spine' }
          : { zh: '跨大陆公路与 66 号西南大通道', en: 'Transcontinental & Route 66 Corridor' },
      waypointsLatLon: pair === 'dc->western' ? pts : [...pts].reverse(),
      type: year < 1926 ? 'rail' : 'highway',
    };
  }

  if (pair === 'dc->canaveral' || pair === 'canaveral->dc') {
    const pts: Array<[number, number]> = [
      FLAGSHIP_LATLON.dc,
      [37.54, -77.44],
      [32.78, -79.93],
      [30.33, -81.66],
      FLAGSHIP_LATLON.canaveral,
    ];
    return {
      name:
        year < 1956
          ? { zh: '大西洋沿岸航线与南下铁道', en: 'Atlantic Coastal & Seaboard Rail Corridor' }
          : { zh: '华盛顿—卡纳维拉尔航天决策航线', en: 'Washington–Cape Canaveral Space Coast Arc' },
      waypointsLatLon: pair === 'dc->canaveral' ? pts : [...pts].reverse(),
      type: year < 1956 ? 'rail' : 'air_space',
    };
  }

  if (pair === 'nyc->canaveral' || pair === 'canaveral->nyc') {
    const pts: Array<[number, number]> = [
      FLAGSHIP_LATLON.nyc,
      [38.91, -77.04],
      [32.78, -79.93],
      FLAGSHIP_LATLON.canaveral,
    ];
    return {
      name: { zh: '东海岸航天与航空走廊', en: 'Atlantic Space Coast & Aviation Arc' },
      waypointsLatLon: pair === 'nyc->canaveral' ? pts : [...pts].reverse(),
      type: 'air_space',
    };
  }

  // western <-> canaveral
  const pts: Array<[number, number]> = [
    FLAGSHIP_LATLON.western,
    [32.78, -96.8], // Dallas
    [29.76, -95.37], // Houston (NASA Mission Control)
    [29.95, -90.07], // New Orleans
    FLAGSHIP_LATLON.canaveral,
  ];
  return {
    name: { zh: '西南高原—休斯顿任务中心—卡纳维拉尔航天弧线', en: 'Southwest–Houston Mission Control–Space Coast Arc' },
    waypointsLatLon: pair === 'western->canaveral' ? pts : [...pts].reverse(),
    type: 'air_space',
  };
}
