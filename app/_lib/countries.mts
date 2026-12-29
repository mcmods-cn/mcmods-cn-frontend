import { normalizeUILocale, type UILocale } from "./ui-locale.mts";

export type GeoPoint = { lat: number; lng: number };
export type Country = GeoPoint & {
  code: string;
  flagCode: string;
  aliases: readonly string[];
};

// ISO 3166-1 assignments. Approximate centers from Google's DSPL canonical
// countries.csv, updated for newer codes and representative islands in groups.
// Each search field starts with the alpha-3 code and Simplified Chinese pinyin.
const entries: [code: string, lat: number, lng: number, aliases: string][] = [
  ["AD", 42.5462, 1.6016, "AND|andaoer"],
  ["AE", 23.4241, 53.8478, "ARE|alabolianheqiuzhangguo|UAE|阿联酋|阿聯酋|alianqiu"],
  ["AF", 33.9391, 67.71, "AFG|afuhan"],
  ["AG", 17.0608, -61.7964, "ATG|antiguahebabuda"],
  ["AI", 18.2206, -63.0686, "AIA|anguila"],
  ["AL", 41.1533, 20.1683, "ALB|aerbaniya"],
  ["AM", 40.0691, 45.0382, "ARM|yameiniya"],
  ["AO", -11.2027, 17.8739, "AGO|angela"],
  ["AQ", -75.251, -0.0714, "ATA|nanjizhou"],
  ["AR", -38.4161, -63.6167, "ARG|agenting"],
  ["AS", -14.271, -170.1322, "ASM|meishusamoya"],
  ["AT", 47.5162, 14.5501, "AUT|aodili"],
  ["AU", -25.2744, 133.7751, "AUS|aodaliya|澳洲|aozhou"],
  ["AW", 12.5211, -69.9683, "ABW|aluba"],
  ["AX", 60.18, 19.96, "ALA|aolanqundao"],
  ["AZ", 40.1431, 47.5769, "AZE|asaibaijiang"],
  ["BA", 43.9159, 17.6791, "BIH|bosiniyaheheisegeweina|波黑|bohei"],
  ["BB", 13.1939, -59.5432, "BRB|babaduosi"],
  ["BD", 23.685, 90.3563, "BGD|mengjialaguo"],
  ["BE", 50.5039, 4.4699, "BEL|bilishi"],
  ["BF", 12.2383, -1.5616, "BFA|bujinafasuo"],
  ["BG", 42.7339, 25.4858, "BGR|baojialiya"],
  ["BH", 25.9304, 50.6378, "BHR|balin"],
  ["BI", -3.3731, 29.9189, "BDI|bulongdi"],
  ["BJ", 9.3077, 2.3158, "BEN|beining"],
  ["BL", 17.9, -62.83, "BLM|shengbataileimi"],
  ["BM", 32.3214, -64.7574, "BMU|baimuda"],
  ["BN", 4.5353, 114.7277, "BRN|wenlai"],
  ["BO", -16.2902, -63.5887, "BOL|boliweiya"],
  ["BQ", 12.18, -68.25, "BES|heshujialeibiqu|Bonaire|Saba|Sint Eustatius"],
  ["BR", -14.235, -51.9253, "BRA|baxi|Brasil"],
  ["BS", 25.0343, -77.3963, "BHS|bahama"],
  ["BT", 27.5142, 90.4336, "BTN|budan"],
  ["BV", -54.4232, 3.4132, "BVT|buweidao"],
  ["BW", -22.3285, 24.6849, "BWA|bociwana"],
  ["BY", 53.7098, 27.9534, "BLR|baieluosi"],
  ["BZ", 17.1899, -88.4976, "BLZ|bolizi"],
  ["CA", 56.1304, -106.3468, "CAN|jianada"],
  ["CC", -12.1642, 96.871, "CCK|kekesijilinqundao"],
  ["CD", -4.0383, 21.7587, "COD|gangguojin|DRC"],
  ["CF", 6.6111, 20.9394, "CAF|zhongfeigongheguo"],
  ["CG", -0.228, 15.8277, "COG|gangguobu"],
  ["CH", 46.8182, 8.2275, "CHE|ruishi"],
  ["CI", 7.54, -5.5471, "CIV|ketediwa|Ivory Coast"],
  ["CK", -21.2367, -159.7777, "COK|kukequndao"],
  ["CL", -35.6751, -71.543, "CHL|zhili"],
  ["CM", 7.3697, 12.3547, "CMR|kamailong"],
  ["CN", 35.8617, 104.1954, "CHN|zhongguo|中国大陆|中國大陸|大陆|大陸|内地|內地|中华人民共和国|中華人民共和國|dalu|neidi|mainland china|china mainland|prc|zg"],
  ["CO", 4.5709, -74.2973, "COL|gelunbiya"],
  ["CR", 9.7489, -83.7534, "CRI|gesidalijia"],
  ["CU", 21.5218, -77.7812, "CUB|guba"],
  ["CV", 16.0021, -24.0132, "CPV|fodejiao"],
  ["CW", 12.1696, -68.99, "CUW|kulasuo"],
  ["CX", -10.4475, 105.6904, "CXR|shengdandao"],
  ["CY", 35.1264, 33.4299, "CYP|saipulusi"],
  ["CZ", 49.8175, 15.473, "CZE|jieke|Czech Republic"],
  ["DE", 51.1657, 10.4515, "DEU|deguo|Deutschland"],
  ["DJ", 11.8251, 42.5903, "DJI|jibuti"],
  ["DK", 56.2639, 9.5018, "DNK|danmai"],
  ["DM", 15.415, -61.371, "DMA|duominike"],
  ["DO", 18.7357, -70.1627, "DOM|duominijiagongheguo"],
  ["DZ", 28.0339, 1.6596, "DZA|aerjiliya"],
  ["EC", -1.8312, -78.1834, "ECU|eguaduoer"],
  ["EE", 58.5953, 25.0136, "EST|aishaniya"],
  ["EG", 26.8206, 30.8025, "EGY|aiji"],
  ["EH", 24.2155, -12.8858, "ESH|xisahala"],
  ["ER", 15.1794, 39.7823, "ERI|eliteliya"],
  ["ES", 40.4637, -3.7492, "ESP|xibanya|España"],
  ["ET", 9.145, 40.4897, "ETH|aisaiebiya"],
  ["FI", 61.9241, 25.7482, "FIN|fenlan"],
  ["FJ", -16.5782, 179.4144, "FJI|feiji"],
  ["FK", -51.7963, -59.5236, "FLK|fukelanqundao"],
  ["FM", 7.4256, 150.5508, "FSM|mikeluonixiya"],
  ["FO", 61.8926, -6.9118, "FRO|faluoqundao"],
  ["FR", 46.2276, 2.2137, "FRA|faguo"],
  ["GA", -0.8037, 11.6094, "GAB|jiapeng"],
  ["GB", 55.3781, -3.436, "GBR|yingguo|UK|Great Britain|Britain|England|英格兰|英格蘭"],
  ["GD", 12.2628, -61.6042, "GRD|gelinnada"],
  ["GE", 42.3154, 43.3569, "GEO|gelujiya"],
  ["GF", 3.9339, -53.1258, "GUF|fashuguiyana"],
  ["GG", 49.4657, -2.5853, "GGY|genxidao"],
  ["GH", 7.9465, -1.0232, "GHA|jiana"],
  ["GI", 36.1377, -5.3454, "GIB|zhibuluotuo"],
  ["GL", 71.7069, -42.6043, "GRL|gelinglan"],
  ["GM", 13.4432, -15.3101, "GMB|gangbiya"],
  ["GN", 9.9456, -9.6966, "GIN|jineiya"],
  ["GP", 16.23, -61.55, "GLP|guadeluopu"],
  ["GQ", 1.6508, 10.2679, "GNQ|chidaojineiya"],
  ["GR", 39.0742, 21.8243, "GRC|xila"],
  ["GS", -54.4296, -36.5879, "SGS|nanqiaozhiyahenansangweiqiqundao"],
  ["GT", 15.7835, -90.2308, "GTM|weidimala"],
  ["GU", 13.4443, 144.7937, "GUM|guandao"],
  ["GW", 11.8037, -15.1804, "GNB|jineiyabishao"],
  ["GY", 4.8604, -58.9302, "GUY|guiyana"],
  ["HK", 22.3964, 114.1095, "HKG|xianggang|香港|香港特别行政区|香港特別行政區|Hong Kong|HKSAR|xg|zhongguoxianggang"],
  ["HM", -53.0818, 73.5042, "HMD|hededaohemaiketangnaqundao"],
  ["HN", 15.2, -86.2419, "HND|hongdulasi"],
  ["HR", 45.1, 15.2, "HRV|keluodiya"],
  ["HT", 18.9712, -72.2852, "HTI|haidi"],
  ["HU", 47.1625, 19.5033, "HUN|xiongyali"],
  ["ID", -0.7893, 113.9213, "IDN|yindunixiya|Indonesia|印尼|yinni"],
  ["IE", 53.4129, -8.2439, "IRL|aierlan"],
  ["IL", 31.0461, 34.8516, "ISR|yiselie"],
  ["IM", 54.2361, -4.5481, "IMN|maendao"],
  ["IN", 20.5937, 78.9629, "IND|yindu"],
  ["IO", -6.3432, 71.8765, "IOT|yingshuyinduyanglingdi"],
  ["IQ", 33.2232, 43.6793, "IRQ|yilake"],
  ["IR", 32.4279, 53.688, "IRN|yilang"],
  ["IS", 64.9631, -19.0208, "ISL|bingdao"],
  ["IT", 41.8719, 12.5674, "ITA|yidali"],
  ["JE", 49.2144, -2.1313, "JEY|zexidao"],
  ["JM", 18.1096, -77.2975, "JAM|yamaijia"],
  ["JO", 30.5852, 36.2384, "JOR|yuedan"],
  ["JP", 36.2048, 138.2529, "JPN|riben|Nippon|Nihon|rb"],
  ["KE", -0.0236, 37.9062, "KEN|kenniya"],
  ["KG", 41.2044, 74.7661, "KGZ|jierjisisitan"],
  ["KH", 12.5657, 104.991, "KHM|jianpuzhai"],
  ["KI", 1.87, -157.39, "KIR|jilibasi"],
  ["KM", -11.875, 43.8722, "COM|kemoluo"],
  ["KN", 17.3578, -62.783, "KNA|shengjiciheniweisi"],
  ["KP", 40.3399, 127.5101, "PRK|chaoxian|DPRK"],
  ["KR", 35.9078, 127.7669, "KOR|hanguo|Korea|ROK|大韩民国|大韓民國"],
  ["KW", 29.3117, 47.4818, "KWT|keweite"],
  ["KY", 19.5135, -80.567, "CYM|kaimanqundao"],
  ["KZ", 48.0196, 66.9237, "KAZ|hasakesitan"],
  ["LA", 19.8563, 102.4955, "LAO|laowo"],
  ["LB", 33.8547, 35.8623, "LBN|libanen"],
  ["LC", 13.9094, -60.9789, "LCA|shengluxiya"],
  ["LI", 47.166, 9.5554, "LIE|liezhidunshideng"],
  ["LK", 7.8731, 80.7718, "LKA|sililanka"],
  ["LR", 6.4281, -9.4295, "LBR|libiliya"],
  ["LS", -29.61, 28.2336, "LSO|laisuotuo"],
  ["LT", 55.1694, 23.8813, "LTU|litaowan"],
  ["LU", 49.8153, 6.1296, "LUX|lusenbao"],
  ["LV", 56.8796, 24.6032, "LVA|latuoweiya"],
  ["LY", 26.3351, 17.2283, "LBY|libiya"],
  ["MA", 31.7917, -7.0926, "MAR|moluoge"],
  ["MC", 43.7503, 7.4128, "MCO|monage"],
  ["MD", 47.4116, 28.3699, "MDA|moerduowa"],
  ["ME", 42.7087, 19.3744, "MNE|heishan"],
  ["MF", 18.08, -63.05, "MAF|fashushengmading"],
  ["MG", -18.7669, 46.8691, "MDG|madajiasijia"],
  ["MH", 7.1315, 171.1845, "MHL|mashaoerqundao"],
  ["MK", 41.6086, 21.7453, "MKD|beimaqidun"],
  ["ML", 17.5707, -3.9962, "MLI|mali"],
  ["MM", 21.914, 95.9562, "MMR|miandian|Burma"],
  ["MN", 46.8625, 103.8467, "MNG|menggu"],
  ["MO", 22.1987, 113.5439, "MAC|aomen|澳门|澳門|澳门特别行政区|澳門特別行政區|Macao|Macau|zhongguoaomen"],
  ["MP", 17.3308, 145.3847, "MNP|beimaliyanaqundao"],
  ["MQ", 14.6415, -61.0242, "MTQ|matinike"],
  ["MR", 21.0079, -10.9408, "MRT|maolitaniya"],
  ["MS", 16.7425, -62.1874, "MSR|mengtesailate"],
  ["MT", 35.9375, 14.3754, "MLT|maerta"],
  ["MU", -20.3484, 57.5522, "MUS|maoliqiusi"],
  ["MV", 3.2, 73.22, "MDV|maerdaifu"],
  ["MW", -13.2543, 34.3015, "MWI|malawei"],
  ["MX", 23.6345, -102.5528, "MEX|moxige"],
  ["MY", 4.2105, 101.9758, "MYS|malaixiya|马来西亚|大马|大馬"],
  ["MZ", -18.6657, 35.5296, "MOZ|mosangbike"],
  ["NA", -22.9576, 18.4904, "NAM|namibiya"],
  ["NC", -20.9043, 165.618, "NCL|xinkaliduoniya"],
  ["NE", 17.6078, 8.0817, "NER|nirier"],
  ["NF", -29.0408, 167.9547, "NFK|nuofukedao"],
  ["NG", 9.082, 8.6753, "NGA|niriliya"],
  ["NI", 12.8654, -85.2072, "NIC|nijialagua"],
  ["NL", 52.1326, 5.2913, "NLD|helan|Holland"],
  ["NO", 60.472, 8.4689, "NOR|nuowei"],
  ["NP", 28.3949, 84.124, "NPL|nipoer"],
  ["NR", -0.5228, 166.9315, "NRU|naolu"],
  ["NU", -19.0544, -169.8672, "NIU|niuai"],
  ["NZ", -40.9006, 174.886, "NZL|xinxilan|纽西兰|紐西蘭"],
  ["OM", 21.5126, 55.9233, "OMN|aman"],
  ["PA", 8.538, -80.7821, "PAN|banama"],
  ["PE", -9.19, -75.0152, "PER|bilu"],
  ["PF", -17.6797, -149.4068, "PYF|fashubolinixiya"],
  ["PG", -6.315, 143.9555, "PNG|babuyaxinjineiya"],
  ["PH", 12.8797, 121.774, "PHL|feilubin"],
  ["PK", 30.3753, 69.3451, "PAK|bajisitan"],
  ["PL", 51.9194, 19.1451, "POL|bolan"],
  ["PM", 46.9419, -56.2711, "SPM|shengpiaierhemikelongqundao"],
  ["PN", -24.7036, -127.4393, "PCN|pitekaienqundao"],
  ["PR", 18.2208, -66.5901, "PRI|boduolige"],
  ["PS", 31.9522, 35.2332, "PSE|baleisitanlingtu"],
  ["PT", 39.3999, -8.2245, "PRT|putaoya"],
  ["PW", 7.515, 134.5825, "PLW|palao"],
  ["PY", -23.4425, -58.4438, "PRY|balagui"],
  ["QA", 25.3548, 51.1839, "QAT|kataer"],
  ["RE", -21.1151, 55.5364, "REU|liuniwang"],
  ["RO", 45.9432, 24.9668, "ROU|luomaniya"],
  ["RS", 44.0165, 21.0059, "SRB|saierweiya"],
  ["RU", 61.524, 105.3188, "RUS|eluosi|Russian Federation"],
  ["RW", -1.9403, 29.8739, "RWA|luwangda"],
  ["SA", 23.8859, 45.0792, "SAU|shatealabo|Saudi|沙特"],
  ["SB", -9.6457, 160.1562, "SLB|suoluomenqundao"],
  ["SC", -4.6796, 55.492, "SYC|saisheer"],
  ["SD", 15.5, 30.0, "SDN|sudan"],
  ["SE", 60.1282, 18.6435, "SWE|ruidian"],
  ["SG", 1.3521, 103.8198, "SGP|xinjiapo|狮城|獅城|新國|xjp"],
  ["SH", -15.96, -5.71, "SHN|shengheleina"],
  ["SI", 46.1512, 14.9955, "SVN|siluowenniya"],
  ["SJ", 77.5536, 23.6703, "SJM|siwaerbaheyangmayan"],
  ["SK", 48.669, 19.699, "SVK|siluofake"],
  ["SL", 8.4606, -11.7799, "SLE|sailaliang"],
  ["SM", 43.9424, 12.4578, "SMR|shengmalinuo"],
  ["SN", 14.4974, -14.4524, "SEN|saineijiaer"],
  ["SO", 5.1521, 46.1996, "SOM|suomali"],
  ["SR", 3.9193, -56.0278, "SUR|sulinan"],
  ["SS", 7.86, 29.69, "SSD|nansudan"],
  ["ST", 0.1864, 6.6131, "STP|shengduomeihepulinxibi"],
  ["SV", 13.7942, -88.8965, "SLV|saerwaduo"],
  ["SX", 18.033, -63.05, "SXM|heshushengmading"],
  ["SY", 34.8021, 38.9968, "SYR|xuliya"],
  ["SZ", -26.5225, 31.4659, "SWZ|siweishilan|Swaziland"],
  ["TC", 21.694, -71.7979, "TCA|tekesihekaikesiqundao"],
  ["TD", 15.4542, 18.7322, "TCD|zhade"],
  ["TF", -49.2804, 69.3486, "ATF|fashunanbulingdi"],
  ["TG", 8.6195, 0.8248, "TGO|duoge"],
  ["TH", 15.87, 100.9925, "THA|taiguo"],
  ["TJ", 38.861, 71.2761, "TJK|tajikesitan"],
  ["TK", -8.9674, -171.8559, "TKL|tuokelao"],
  ["TL", -8.8742, 125.7275, "TLS|dongdiwen|East Timor"],
  ["TM", 38.9697, 59.5563, "TKM|tukumansitan"],
  ["TN", 33.8869, 9.5375, "TUN|tunisi"],
  ["TO", -21.179, -175.1982, "TON|tangjia"],
  ["TR", 38.9637, 35.2433, "TUR|tuerqi|Turkey|Türkiye"],
  ["TT", 10.6918, -61.2225, "TTO|telinidaheduobage"],
  ["TV", -7.1095, 177.6493, "TUV|tuwalu"],
  ["TW", 23.6978, 120.9605, "TWN|taiwan|台湾|台灣|臺灣|中国台湾省|中國臺灣|zhongguotaiwan|Taiwan"],
  ["TZ", -6.369, 34.8888, "TZA|tansangniya"],
  ["UA", 48.3794, 31.1656, "UKR|wukelan"],
  ["UG", 1.3733, 32.2903, "UGA|wuganda"],
  ["UM", 19.28, 166.62, "UMI|meiguobentuwaixiaodaoyu"],
  ["US", 37.0902, -95.7129, "USA|meiguo|America|United States of America|美利坚合众国|美利堅合眾國|美國|mg"],
  ["UY", -32.5228, -55.7658, "URY|wulagui"],
  ["UZ", 41.3775, 64.5853, "UZB|wuzibiekesitan"],
  ["VA", 41.9029, 12.4534, "VAT|fandigang"],
  ["VC", 12.9843, -61.2872, "VCT|shengwensentehegelinnadingsi"],
  ["VE", 6.4238, -66.5897, "VEN|weineiruila"],
  ["VG", 18.4207, -64.64, "VGB|yingshuweierjingqundao"],
  ["VI", 18.3358, -64.8963, "VIR|meishuweierjingqundao"],
  ["VN", 14.0583, 108.2772, "VNM|yuenan|Viet Nam"],
  ["VU", -15.3767, 166.9592, "VUT|wanuatu"],
  ["WF", -13.7688, -177.1561, "WLF|walisihefutuna"],
  ["WS", -13.759, -172.1046, "WSM|samoya"],
  ["YE", 15.5527, 48.5164, "YEM|yemen"],
  ["YT", -12.8275, 45.1662, "MYT|mayuete"],
  ["ZA", -30.5595, 22.9375, "ZAF|nanfei"],
  ["ZM", -13.1339, 27.8493, "ZMB|zanbiya"],
  ["ZW", -19.0154, 29.1549, "ZWE|jinbabuwei"],
];

const chinaCodes = ["CN", "HK", "MO", "TW"];
const labels: Record<UILocale, [string, string, string, string]> = {
  "zh-CN": ["中国", "中国香港", "中国澳门", "中国台湾"],
  "zh-TW": ["中國", "中國香港", "中國澳門", "中國台灣"],
  "en-US": ["China", "Hong Kong, China", "Macao, China", "Taiwan, China"],
  "ja-JP": ["中国", "中国・香港", "中国・マカオ", "中国・台湾"],
  "fr-FR": ["Chine", "Hong Kong (Chine)", "Macao (Chine)", "Taïwan (Chine)"],
  "de-DE": ["China", "Hongkong (China)", "Macau (China)", "Taiwan (China)"],
  "es-ES": ["China", "Hong Kong (China)", "Macao (China)", "Taiwán (China)"],
  "ru-RU": ["Китай", "Гонконг (Китай)", "Макао (Китай)", "Тайвань (Китай)"],
};

export const countries: readonly Country[] = entries.map(([code, lat, lng, aliases]) => ({
  code, lat, lng, aliases: aliases.split("|"), flagCode: chinaCodes.includes(code) ? "CN" : code,
}));
const byCode = new Map(countries.map(country => [country.code, country]));

export function getCountry(code: string) {
  return byCode.get(code.trim().toUpperCase());
}

const names = new Map<UILocale, Intl.DisplayNames>();

export function formatCountryDisplay(code: string, locale: string): string {
  const country = getCountry(code);
  if (!country) return code; // Preserve legacy free-text values in diagnostics.
  const lang = normalizeUILocale(locale) ?? "en-US";
  const index = chinaCodes.indexOf(country.code);
  if (index >= 0) return labels[lang][index];
  if (!names.has(lang)) names.set(lang, new Intl.DisplayNames(lang, { type: "region" }));
  return names.get(lang)!.of(country.code) ?? country.code;
}

function normalize(text: string) {
  return text.toLowerCase().normalize("NFKD").replace(/[\p{M}\p{P}\s]/gu, "").replaceAll("臺", "台");
}

// Construct each locale's collator and search keys only once, on opening the picker.
type SearchEntry = { country: Country; name: string; keys: string[] };
const indexes = new Map<UILocale, SearchEntry[]>();

function searchIndex(locale: UILocale) {
  const cached = indexes.get(locale);
  if (cached) return cached;
  const collator = new Intl.Collator(locale);
  const index = countries.map(country => {
    const name = formatCountryDisplay(country.code, locale);
    const keys = [name, ...["zh-CN", "zh-TW", "en-US"].map(lang => formatCountryDisplay(country.code, lang)),
      ...country.aliases].map(normalize);
    return { country, name, keys };
  });
  const order = (code: string) => chinaCodes.includes(code) ? chinaCodes.indexOf(code) : chinaCodes.length;
  index.sort((a, b) => order(a.country.code) - order(b.country.code) || collator.compare(a.name, b.name));
  indexes.set(locale, index);
  return index;
}

export function searchCountries(query: string, locale: string): Country[] {
  const term = normalize(query);
  const code = getCountry(term);
  if (code) return [code];
  const index = searchIndex(normalizeUILocale(locale) ?? "en-US");
  if (!term) return query.trim() ? [] : index.map(entry => entry.country);
  const exact: Country[] = [], prefix: Country[] = [], partial: Country[] = [];
  for (const { country, keys } of index) {
    if (keys.includes(term)) exact.push(country);
    else if (keys.some(key => key.startsWith(term))) prefix.push(country);
    else if (keys.some(key => key.includes(term))) partial.push(country);
  }
  return [...exact, ...prefix, ...partial];
}

const radians = Math.PI / 180;
const earthRadiusKm = 6371.0088;

export function findNearbyCountries(lat: number, lng: number, limit = 12) {
  return countries.map(country => {
    const dLat = (country.lat - lat) * radians;
    const dLng = (country.lng - lng) * radians;
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(lat * radians) * Math.cos(country.lat * radians) * Math.sin(dLng / 2) ** 2;
    const distanceKm = 2 * earthRadiusKm * Math.asin(Math.sqrt(Math.min(1, a)));
    return { ...country, distanceKm };
  }).sort((a, b) => a.distanceKm - b.distanceKm).slice(0, Math.max(0, limit));
}

export function projectEquirectangular(lat: number, lng: number, width: number, height: number) {
  return { x: (lng + 180) / 360 * width, y: (90 - lat) / 180 * height };
}

export function unprojectPoint(x: number, y: number, width: number, height: number): GeoPoint {
  return { lat: 90 - y / height * 180, lng: x / width * 360 - 180 };
}
