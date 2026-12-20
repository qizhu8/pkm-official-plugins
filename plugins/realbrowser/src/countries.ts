/**
 * Country presets for "simulate access from another country": the languages, time zones and a reference location
 * (the capital) that a visitor from there typically has. Used to fill an identity's emulation in one click and to
 * check that what an identity claims (time zone, language, location, proxy exit country) is consistent.
 */

export interface Country {
  code: string;
  /** English name; the view translates through Intl.DisplayNames. */
  name: string;
  /** BCP 47 tags, most common first. */
  languages: string[];
  /** IANA time zones, the capital's first. */
  timezones: string[];
  /** Reference point (capital) and a radius that covers most of the country, km. */
  lat: number;
  lon: number;
  radiusKm: number;
}

const C = (code: string, name: string, languages: string[], timezones: string[], lat: number, lon: number, radiusKm: number): Country =>
  ({ code, name, languages, timezones, lat, lon, radiusKm });

export const COUNTRIES: Country[] = [
  C("US", "United States", ["en-US"], ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Phoenix", "America/Anchorage", "Pacific/Honolulu"], 38.9072, -77.0369, 4500),
  C("CA", "Canada", ["en-CA", "fr-CA"], ["America/Toronto", "America/Vancouver", "America/Edmonton", "America/Winnipeg", "America/Halifax", "America/St_Johns"], 45.4215, -75.6972, 4500),
  C("MX", "Mexico", ["es-MX"], ["America/Mexico_City", "America/Tijuana", "America/Monterrey", "America/Cancun"], 19.4326, -99.1332, 1800),
  C("BR", "Brazil", ["pt-BR"], ["America/Sao_Paulo", "America/Manaus", "America/Recife"], -15.7939, -47.8828, 2800),
  C("AR", "Argentina", ["es-AR"], ["America/Argentina/Buenos_Aires"], -34.6037, -58.3816, 2000),
  C("GB", "United Kingdom", ["en-GB"], ["Europe/London"], 51.5074, -0.1278, 700),
  C("IE", "Ireland", ["en-IE", "ga-IE"], ["Europe/Dublin"], 53.3498, -6.2603, 300),
  C("FR", "France", ["fr-FR"], ["Europe/Paris"], 48.8566, 2.3522, 900),
  C("DE", "Germany", ["de-DE"], ["Europe/Berlin"], 52.52, 13.405, 700),
  C("NL", "Netherlands", ["nl-NL"], ["Europe/Amsterdam"], 52.3676, 4.9041, 250),
  C("BE", "Belgium", ["nl-BE", "fr-BE"], ["Europe/Brussels"], 50.8503, 4.3517, 200),
  C("CH", "Switzerland", ["de-CH", "fr-CH", "it-CH"], ["Europe/Zurich"], 46.948, 7.4474, 250),
  C("AT", "Austria", ["de-AT"], ["Europe/Vienna"], 48.2082, 16.3738, 500),
  C("ES", "Spain", ["es-ES", "ca-ES"], ["Europe/Madrid", "Atlantic/Canary"], 40.4168, -3.7038, 1900),
  C("PT", "Portugal", ["pt-PT"], ["Europe/Lisbon", "Atlantic/Azores"], 38.7223, -9.1393, 1500),
  C("IT", "Italy", ["it-IT"], ["Europe/Rome"], 41.9028, 12.4964, 800),
  C("SE", "Sweden", ["sv-SE"], ["Europe/Stockholm"], 59.3293, 18.0686, 1200),
  C("NO", "Norway", ["nb-NO"], ["Europe/Oslo"], 59.9139, 10.7522, 1500),
  C("DK", "Denmark", ["da-DK"], ["Europe/Copenhagen"], 55.6761, 12.5683, 400),
  C("FI", "Finland", ["fi-FI", "sv-FI"], ["Europe/Helsinki"], 60.1699, 24.9384, 1000),
  C("PL", "Poland", ["pl-PL"], ["Europe/Warsaw"], 52.2297, 21.0122, 500),
  C("UA", "Ukraine", ["uk-UA"], ["Europe/Kyiv"], 50.4501, 30.5234, 900),
  C("RU", "Russia", ["ru-RU"], ["Europe/Moscow", "Asia/Yekaterinburg", "Asia/Novosibirsk", "Asia/Vladivostok"], 55.7558, 37.6173, 6000),
  C("TR", "Turkey", ["tr-TR"], ["Europe/Istanbul"], 39.9334, 32.8597, 1000),
  C("AE", "United Arab Emirates", ["ar-AE", "en-AE"], ["Asia/Dubai"], 24.4539, 54.3773, 400),
  C("SA", "Saudi Arabia", ["ar-SA"], ["Asia/Riyadh"], 24.7136, 46.6753, 1400),
  C("EG", "Egypt", ["ar-EG"], ["Africa/Cairo"], 30.0444, 31.2357, 900),
  C("ZA", "South Africa", ["en-ZA", "af-ZA"], ["Africa/Johannesburg"], -25.7479, 28.2293, 1200),
  C("NG", "Nigeria", ["en-NG"], ["Africa/Lagos"], 9.0765, 7.3986, 900),
  C("IN", "India", ["en-IN", "hi-IN"], ["Asia/Kolkata"], 28.6139, 77.209, 2500),
  C("CN", "China", ["zh-CN"], ["Asia/Shanghai", "Asia/Urumqi"], 39.9042, 116.4074, 3500),
  C("HK", "Hong Kong", ["zh-HK", "en-HK"], ["Asia/Hong_Kong"], 22.3193, 114.1694, 60),
  C("TW", "Taiwan", ["zh-TW"], ["Asia/Taipei"], 25.033, 121.5654, 400),
  C("JP", "Japan", ["ja-JP"], ["Asia/Tokyo"], 35.6762, 139.6503, 1800),
  C("KR", "South Korea", ["ko-KR"], ["Asia/Seoul"], 37.5665, 126.978, 500),
  C("SG", "Singapore", ["en-SG", "zh-SG"], ["Asia/Singapore"], 1.3521, 103.8198, 50),
  C("ID", "Indonesia", ["id-ID"], ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"], -6.2088, 106.8456, 3500),
  C("TH", "Thailand", ["th-TH"], ["Asia/Bangkok"], 13.7563, 100.5018, 1000),
  C("VN", "Vietnam", ["vi-VN"], ["Asia/Ho_Chi_Minh", "Asia/Bangkok"], 21.0278, 105.8342, 1300),
  C("AU", "Australia", ["en-AU"], ["Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane", "Australia/Perth", "Australia/Adelaide"], -35.2809, 149.13, 3500),
  C("NZ", "New Zealand", ["en-NZ"], ["Pacific/Auckland"], -41.2865, 174.7762, 900),
];

const BY_CODE = new Map(COUNTRIES.map(c => [c.code, c]));

export const country = (code: string | undefined | null): Country | undefined => code ? BY_CODE.get(code.toUpperCase()) : undefined;

/** Regional-indicator emoji for an ISO 3166 alpha-2 code ("DE" → 🇩🇪); "" for anything else. */
export function flag(code: string | undefined | null): string {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return "";
  return String.fromCodePoint(...[...code.toUpperCase()].map(ch => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

/** Great-circle distance in km. */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (d: number) => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
