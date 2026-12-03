/**
 * Curated database of popular Tokyo, Kanto, Narita attractions and hotel hubs.
 * Coordinates are verified WGS84 lat/lng values for accurate route optimization.
 */

export const TOKYO_PLACES = [
  // --- 東東京 / 淺草 / 上野 / 秋葉原 ---
  {
    name: '淺草寺 (Senso-ji)',
    aliases: ['淺草寺', '雷門', 'Sensoji', 'Senso-ji', 'Asakusa', '仲見世通'],
    lat: 35.714765,
    lng: 139.796655,
    category: '文化體驗',
    defaultDurationMin: 90,
    area: '淺草',
  },
  {
    name: '東京晴空塔 (Tokyo Skytree)',
    aliases: ['東京晴空塔', '晴空塔', 'Tokyo Skytree', 'Skytree', '押上', '晴空街道'],
    lat: 35.710063,
    lng: 139.8107,
    category: '景點',
    defaultDurationMin: 120,
    area: '墨田・押上',
  },
  {
    name: '上野恩賜公園',
    aliases: ['上野公園', '上野恩賜公園', 'Ueno Park', '上野動物園', '東京國立博物館'],
    lat: 35.714045,
    lng: 139.774099,
    category: '自然風景',
    defaultDurationMin: 90,
    area: '上野',
  },
  {
    name: '阿美橫丁商店街',
    aliases: ['阿美橫丁', 'Ameyoko', '上野阿美橫丁'],
    lat: 35.709934,
    lng: 139.774566,
    category: '購物',
    defaultDurationMin: 75,
    area: '上野',
  },
  {
    name: '秋葉原電器街',
    aliases: ['秋葉原', 'Akihabara', '秋葉原車站', 'Radio Kaikan'],
    lat: 35.698383,
    lng: 139.773072,
    category: '購物',
    defaultDurationMin: 120,
    area: '秋葉原',
  },
  {
    name: '神田明神',
    aliases: ['神田明神', 'Kanda Myojin', '神田神社'],
    lat: 35.701989,
    lng: 139.767887,
    category: '文化體驗',
    defaultDurationMin: 45,
    area: '秋葉原・御茶水',
  },
  {
    name: '谷中銀座商店街',
    aliases: ['谷中銀座', 'Yanaka Ginza', '日暮里'],
    lat: 35.727714,
    lng: 139.765742,
    category: '美食',
    defaultDurationMin: 75,
    area: '日暮里・谷中',
  },
  {
    name: '藏前咖啡街區',
    aliases: ['藏前', 'Kuramae', '藏前咖啡'],
    lat: 35.703784,
    lng: 139.791339,
    category: '美食',
    defaultDurationMin: 60,
    area: '藏前',
  },
  {
    name: '清澄白河咖啡巡禮',
    aliases: ['清澄白河', 'Kiyosumi-Shirakawa', '清澄庭園', '藍瓶咖啡清澄白河'],
    lat: 35.681343,
    lng: 139.799993,
    category: '美食',
    defaultDurationMin: 75,
    area: '清澄白河',
  },
  {
    name: '兩國國技館・墨田北齋美術館',
    aliases: ['兩國', 'Ryogoku', '國技館', '墨田北齋美術館'],
    lat: 35.696993,
    lng: 139.793259,
    category: '文化體驗',
    defaultDurationMin: 90,
    area: '兩國',
  },

  // --- 中央區 / 東京車站 / 銀座 / 築地 / 豐洲 / 台場 ---
  {
    name: '築地場外市場',
    aliases: ['築地市場', '築地場外市場', 'Tsukiji', 'Tsukiji Outer Market'],
    lat: 35.665486,
    lng: 139.770667,
    category: '美食',
    defaultDurationMin: 90,
    area: '築地',
  },
  {
    name: '豐洲市場',
    aliases: ['豐洲市場', 'Toyosu Market', '千客萬來'],
    lat: 35.645163,
    lng: 139.782941,
    category: '美食',
    defaultDurationMin: 90,
    area: '豐洲',
  },
  {
    name: 'teamLab Planets TOKYO (豐洲)',
    aliases: ['teamLab Planets', 'teamLab 豐洲', '豐洲 teamLab'],
    lat: 35.649123,
    lng: 139.789763,
    category: '景點',
    defaultDurationMin: 120,
    area: '豐洲',
  },
  {
    name: 'teamLab Borderless (麻布台之丘)',
    aliases: ['teamLab Borderless', '麻布台之丘', 'Azabudai Hills', '麻布台'],
    lat: 35.661838,
    lng: 139.740748,
    category: '景點',
    defaultDurationMin: 120,
    area: '麻布台・六本木',
  },
  {
    name: '銀座中央通・GINZA SIX',
    aliases: ['銀座', 'Ginza', 'GINZA SIX', '銀座三越', '銀座伊東屋'],
    lat: 35.669571,
    lng: 139.764071,
    category: '購物',
    defaultDurationMin: 120,
    area: '銀座',
  },
  {
    name: '東京車站一番街・丸之內',
    aliases: ['東京車站', 'Tokyo Station', '東京一番街', '丸之內', 'KITTE'],
    lat: 35.681236,
    lng: 139.767125,
    category: '購物',
    defaultDurationMin: 90,
    area: '東京車站',
  },
  {
    name: '皇居東御苑・二重橋',
    aliases: ['皇居', '皇居東御苑', 'Imperial Palace', '二重橋'],
    lat: 35.685175,
    lng: 139.752799,
    category: '文化體驗',
    defaultDurationMin: 75,
    area: '皇居・丸之內',
  },
  {
    name: '日本橋・COREDO 室町',
    aliases: ['日本橋', 'Nihonbashi', 'COREDO室町', '人形町'],
    lat: 35.684056,
    lng: 139.774501,
    category: '購物',
    defaultDurationMin: 75,
    area: '日本橋',
  },
  {
    name: '台場海濱公園・獨角獸鋼彈',
    aliases: ['台場', 'Odaiba', '台場海濱公園', 'DiverCity', '自由女神像', '鋼彈'],
    lat: 35.625418,
    lng: 139.775544,
    category: '景點',
    defaultDurationMin: 120,
    area: '台場',
  },

  // --- 港區 / 六本木 / 東京鐵塔 ---
  {
    name: '東京鐵塔 (Tokyo Tower)',
    aliases: ['東京鐵塔', 'Tokyo Tower', '芝公園', '增上寺'],
    lat: 35.65858,
    lng: 139.745433,
    category: '景點',
    defaultDurationMin: 90,
    area: '港區・芝公園',
  },
  {
    name: '六本木之丘・森美術館',
    aliases: ['六本木之丘', 'Roppongi Hills', 'Tokyo City View', '六本木', '森美術館'],
    lat: 35.660464,
    lng: 139.729249,
    category: '景點',
    defaultDurationMin: 90,
    area: '六本木',
  },
  {
    name: '東京中城 (Tokyo Midtown)',
    aliases: ['東京中城', 'Tokyo Midtown', '國立新美術館'],
    lat: 35.665645,
    lng: 139.731144,
    category: '購物',
    defaultDurationMin: 90,
    area: '六本木',
  },

  // --- 澀谷 / 原宿 / 表參道 / 代官山 / 中目黑 / 惠比壽 ---
  {
    name: 'SHIBUYA SKY (澀谷展望台)',
    aliases: ['SHIBUYA SKY', '澀谷 SKY', '澀谷展望台', 'Shibuya Scramble Square'],
    lat: 35.658483,
    lng: 139.702218,
    category: '景點',
    defaultDurationMin: 90,
    area: '澀谷',
  },
  {
    name: '澀谷十字路口・忠犬八公像',
    aliases: ['澀谷', 'Shibuya', '澀谷十字路口', '八公像', '澀谷中心街', '宮下公園'],
    lat: 35.659482,
    lng: 139.700559,
    category: '購物',
    defaultDurationMin: 120,
    area: '澀谷',
  },
  {
    name: '明治神宮',
    aliases: ['明治神宮', 'Meiji Jingu', 'Meiji Shrine', '代代木公園'],
    lat: 35.676398,
    lng: 139.699326,
    category: '文化體驗',
    defaultDurationMin: 75,
    area: '原宿・代代木',
  },
  {
    name: '原宿竹下通・裏原宿',
    aliases: ['原宿', '竹下通', 'Harajuku', 'Takeshita Street', '貓街'],
    lat: 35.671645,
    lng: 139.703121,
    category: '購物',
    defaultDurationMin: 90,
    area: '原宿',
  },
  {
    name: '表參道・Omotesando Hills',
    aliases: ['表參道', 'Omotesando', '青山', '南青山'],
    lat: 35.665247,
    lng: 139.712314,
    category: '購物',
    defaultDurationMin: 90,
    area: '表參道',
  },
  {
    name: '根津美術館',
    aliases: ['根津美術館', 'Nezu Museum'],
    lat: 35.662201,
    lng: 139.717229,
    category: '文化體驗',
    defaultDurationMin: 75,
    area: '南青山・表參道',
  },
  {
    name: '代官山 蔦屋書店',
    aliases: ['代官山', 'Daikanyama', '蔦屋書店'],
    lat: 35.649123,
    lng: 139.699646,
    category: '購物',
    defaultDurationMin: 75,
    area: '代官山',
  },
  {
    name: '中目黑・目黑川散步',
    aliases: ['中目黑', 'Nakameguro', '目黑川', '星巴克臻選烘焙工坊'],
    lat: 35.644314,
    lng: 139.699166,
    category: '美食',
    defaultDurationMin: 75,
    area: '中目黑',
  },
  {
    name: '惠比壽花園廣場',
    aliases: ['惠比壽', 'Ebisu', '惠比壽花園廣場', '惠比壽橫丁'],
    lat: 35.642466,
    lng: 139.713199,
    category: '美食',
    defaultDurationMin: 75,
    area: '惠比壽',
  },
  {
    name: '下北澤古著街區',
    aliases: ['下北澤', 'Shimokitazawa', '下北沢'],
    lat: 35.661602,
    lng: 139.668265,
    category: '購物',
    defaultDurationMin: 120,
    area: '下北澤',
  },
  {
    name: '豪德寺 (招財貓寺)',
    aliases: ['豪德寺', 'Gotokuji', '招財貓'],
    lat: 35.648787,
    lng: 139.647429,
    category: '文化體驗',
    defaultDurationMin: 60,
    area: '世田谷',
  },

  // --- 新宿 / 池袋 / 中野 / 吉祥寺 / 三鷹 ---
  {
    name: '新宿御苑',
    aliases: ['新宿御苑', 'Shinjuku Gyoen'],
    lat: 35.685176,
    lng: 139.710052,
    category: '自然風景',
    defaultDurationMin: 90,
    area: '新宿',
  },
  {
    name: '新宿歌舞伎町・東急歌舞伎町塔',
    aliases: ['歌舞伎町', '新宿', 'Shinjuku', 'Kabukicho', '思出橫丁', '黃金街', '哥吉拉'],
    lat: 35.695284,
    lng: 139.702446,
    category: '美食',
    defaultDurationMin: 120,
    area: '新宿',
  },
  {
    name: '東京都廳展望室',
    aliases: ['東京都廳', 'Tokyo Metropolitan Government Building', '都廳展望台'],
    lat: 35.689634,
    lng: 139.692101,
    category: '景點',
    defaultDurationMin: 60,
    area: '西新宿',
  },
  {
    name: '須賀神社 (你的名字階梯)',
    aliases: ['須賀神社', 'Suga Shrine', '你的名字'],
    lat: 35.685042,
    lng: 139.722455,
    category: '景點',
    defaultDurationMin: 45,
    area: '四谷・新宿',
  },
  {
    name: '神樂坂散步',
    aliases: ['神樂坂', 'Kagurazaka', '赤城神社'],
    lat: 35.701988,
    lng: 139.738518,
    category: '美食',
    defaultDurationMin: 75,
    area: '神樂坂',
  },
  {
    name: '池袋太陽城 (Sunshine City)',
    aliases: ['池袋', 'Ikebukuro', '太陽城', 'Sunshine City', '寶可夢中心池袋'],
    lat: 35.728926,
    lng: 139.719257,
    category: '購物',
    defaultDurationMin: 120,
    area: '池袋',
  },
  {
    name: '中野百老匯 (Nakano Broadway)',
    aliases: ['中野', 'Nakano Broadway', '中野百老匯'],
    lat: 35.709172,
    lng: 139.665645,
    category: '購物',
    defaultDurationMin: 90,
    area: '中野',
  },
  {
    name: '吉祥寺・井之頭恩賜公園',
    aliases: ['吉祥寺', 'Kichijoji', '井之頭公園', '口琴橫丁'],
    lat: 35.700399,
    lng: 139.574446,
    category: '自然風景',
    defaultDurationMin: 120,
    area: '吉祥寺',
  },
  {
    name: '三鷹之森吉卜力美術館',
    aliases: ['吉卜力美術館', '三鷹之森吉卜力美術館', 'Ghibli Museum', '三鷹'],
    lat: 35.696238,
    lng: 139.570432,
    category: '文化體驗',
    defaultDurationMin: 120,
    area: '三鷹・吉祥寺',
  },
  {
    name: '東京華納兄弟哈利波特影城',
    aliases: ['哈利波特影城', 'Harry Potter', '豐島園', 'Studio Tour Tokyo'],
    lat: 35.744374,
    lng: 139.646118,
    category: '主題樂園',
    defaultDurationMin: 240,
    area: '練馬・豐島園',
  },

  // --- 東京迪士尼渡假區 ---
  {
    name: '東京迪士尼樂園 (Disneyland)',
    aliases: ['東京迪士尼樂園', '迪士尼樂園', 'Tokyo Disneyland', 'TDL'],
    lat: 35.632896,
    lng: 139.880394,
    category: '主題樂園',
    defaultDurationMin: 480,
    area: '舞濱・千葉',
  },
  {
    name: '東京迪士尼海洋 (DisneySea)',
    aliases: ['東京迪士尼海洋', '迪士尼海洋', 'Tokyo DisneySea', 'TDS', '夢幻泉鄉'],
    lat: 35.626711,
    lng: 139.885078,
    category: '主題樂園',
    defaultDurationMin: 480,
    area: '舞濱・千葉',
  },

  // --- 郊區熱門一日遊 & 成田周邊 ---
  {
    name: '橫濱紅磚倉庫・港未來',
    aliases: ['橫濱', 'Yokohama', '紅磚倉庫', '港未來', '橫濱中華街', '鋼彈工廠'],
    lat: 35.452619,
    lng: 139.642848,
    category: '郊區一日',
    defaultDurationMin: 240,
    area: '橫濱',
  },
  {
    name: '鎌倉大佛・長谷寺',
    aliases: ['鎌倉', 'Kamakura', '鎌倉大佛', '鶴岡八幡宮', '小町通'],
    lat: 35.316702,
    lng: 139.535751,
    category: '郊區一日',
    defaultDurationMin: 240,
    area: '鎌倉',
  },
  {
    name: '鎌倉高校前平交道・江之島',
    aliases: ['江之島', 'Enoshima', '鎌倉高校前', '湘南', '灌籃高手'],
    lat: 35.306765,
    lng: 139.500557,
    category: '郊區一日',
    defaultDurationMin: 180,
    area: '湘南・江之島',
  },
  {
    name: '川越小江戶・冰川神社',
    aliases: ['川越', 'Kawagoe', '小江戶', '冰川神社', '藏造老街'],
    lat: 35.923415,
    lng: 139.483155,
    category: '郊區一日',
    defaultDurationMin: 210,
    area: '川越・埼玉',
  },
  {
    name: '高尾山纜車・藥王院',
    aliases: ['高尾山', 'Mount Takao', 'Takao'],
    lat: 35.625192,
    lng: 139.243658,
    category: '自然風景',
    defaultDurationMin: 240,
    area: '八王子',
  },
  {
    name: '富士山河口湖・天上山公園',
    aliases: ['河口湖', 'Kawaguchiko', '富士山', '新倉山淺間公園'],
    lat: 35.504251,
    lng: 138.771272,
    category: '郊區一日',
    defaultDurationMin: 360,
    area: '河口湖・山梨',
  },
  {
    name: '箱根神社・蘆之湖',
    aliases: ['箱根', 'Hakone', '箱根神社', '蘆之湖', '大涌谷'],
    lat: 35.204731,
    lng: 139.025311,
    category: '郊區一日',
    defaultDurationMin: 360,
    area: '箱根',
  },
  {
    name: '輕井澤王子購物廣場・舊輕井澤',
    aliases: ['輕井澤', 'Karuizawa', '輕井澤銀座', '雲場池'],
    lat: 36.340147,
    lng: 138.634507,
    category: '郊區一日',
    defaultDurationMin: 360,
    area: '輕井澤',
  },
  {
    name: '酒酒井 Premium Outlets',
    aliases: ['酒酒井', 'Shisui Premium Outlets', '酒酒井Outlet'],
    lat: 35.718678,
    lng: 140.295197,
    category: '購物',
    defaultDurationMin: 150,
    area: '成田・酒酒井',
  },
  {
    name: '成田山新勝寺・表參道',
    aliases: ['成田山新勝寺', '成田山', 'Naritasan', '成田表參道', '川豐鰻魚飯'],
    lat: 35.786022,
    lng: 140.318356,
    category: '文化體驗',
    defaultDurationMin: 120,
    area: '成田',
  },
  {
    name: 'AEON MALL 成田購物中心',
    aliases: ['AEON成田', 'AEON MALL Narita', '永旺夢樂城成田'],
    lat: 35.792466,
    lng: 140.321899,
    category: '購物',
    defaultDurationMin: 90,
    area: '成田',
  },

  // --- 常見飯店住宿樞紐 (方便設定 Check-in 飯店) ---
  {
    name: '上野車站周邊飯店區',
    aliases: ['上野飯店', '上野車站', 'Ueno Station', '京成上野'],
    lat: 35.713768,
    lng: 139.777254,
    category: '飯店住宿',
    defaultDurationMin: 30,
    area: '上野',
  },
  {
    name: '新宿車站周邊飯店區',
    aliases: ['新宿飯店', '新宿車站', 'Shinjuku Station', '新宿格拉斯麗飯店'],
    lat: 35.689607,
    lng: 139.700571,
    category: '飯店住宿',
    defaultDurationMin: 30,
    area: '新宿',
  },
  {
    name: '淺草・押上周邊飯店區',
    aliases: ['淺草飯店', '淺草車站', 'Asakusa Station'],
    lat: 35.711867,
    lng: 139.798315,
    category: '飯店住宿',
    defaultDurationMin: 30,
    area: '淺草',
  },
  {
    name: '東京車站・日本橋周邊飯店區',
    aliases: ['東京車站飯店', '八重洲', '大手町', '日本橋飯店'],
    lat: 35.681236,
    lng: 139.767125,
    category: '飯店住宿',
    defaultDurationMin: 30,
    area: '東京車站',
  },
  {
    name: '銀座・日比谷周邊飯店區',
    aliases: ['銀座飯店', '銀座車站', '東銀座', '日比谷'],
    lat: 35.671989,
    lng: 139.765428,
    category: '飯店住宿',
    defaultDurationMin: 30,
    area: '銀座',
  },
  {
    name: '澀谷車站周邊飯店區',
    aliases: ['澀谷飯店', '澀谷車站', 'Shibuya Station', '澀谷Stream'],
    lat: 35.658034,
    lng: 139.701636,
    category: '飯店住宿',
    defaultDurationMin: 30,
    area: '澀谷',
  },
  {
    name: '品川車站周邊飯店區',
    aliases: ['品川飯店', '品川車站', 'Shinagawa Station', '品川王子'],
    lat: 35.628471,
    lng: 139.73876,
    category: '飯店住宿',
    defaultDurationMin: 30,
    area: '品川',
  },
  {
    name: '池袋車站周邊飯店區',
    aliases: ['池袋飯店', '池袋車站', 'Ikebukuro Station'],
    lat: 35.729503,
    lng: 139.7109,
    category: '飯店住宿',
    defaultDurationMin: 30,
    area: '池袋',
  },
  {
    name: '日暮里車站周邊飯店區',
    aliases: ['日暮里飯店', '日暮里車站', 'Nippori Station'],
    lat: 35.727772,
    lng: 139.770987,
    category: '飯店住宿',
    defaultDurationMin: 30,
    area: '日暮里',
  },
  {
    name: '成田機場周邊飯店區',
    aliases: ['成田機場飯店', '成田東武', '日航成田', 'Narita Airport Hotel'],
    lat: 35.776471,
    lng: 140.386327,
    category: '飯店住宿',
    defaultDurationMin: 30,
    area: '成田機場',
  },
];

/**
 * Search curated Tokyo/Kanto places with fuzzy relevance scoring.
 */
export function searchLocalPlaces(query = '', { category = '', limit = 10 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const cat = String(category || '').trim();

  const pool = cat
    ? TOKYO_PLACES.filter((p) => p.category === cat)
    : TOKYO_PLACES;

  if (!q) {
    return pool.slice(0, limit).map((p) => ({
      ...p,
      source: 'local-curated',
    }));
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  const scored = [];

  for (const place of pool) {
    const nameLower = place.name.toLowerCase();
    const areaLower = place.area.toLowerCase();
    const catLower = place.category.toLowerCase();
    const aliasesLower = place.aliases.map((a) => a.toLowerCase());
    const searchable = [nameLower, areaLower, catLower, ...aliasesLower].join(' ');

    let score = 0;

    if (nameLower === q || aliasesLower.includes(q)) {
      score += 120;
    } else if (nameLower.startsWith(q) || aliasesLower.some((a) => a.startsWith(q))) {
      score += 85;
    } else if (nameLower.includes(q) || aliasesLower.some((a) => a.includes(q))) {
      score += 65;
    } else if (areaLower.includes(q)) {
      score += 40;
    } else if (tokens.length > 1 && tokens.every((t) => searchable.includes(t))) {
      score += 35;
    }

    if (score > 0) {
      scored.push({ place, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ place }) => ({
    ...place,
    source: 'local-curated',
  }));
}
