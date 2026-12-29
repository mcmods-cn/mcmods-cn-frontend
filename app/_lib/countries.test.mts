import assert from "node:assert/strict";
import test from "node:test";
import {
  countries, findNearbyCountries, formatCountryDisplay, getCountry, projectEquirectangular,
  searchCountries, unprojectPoint,
} from "./countries.mts";
import { uiLocaleCodes, type UILocale } from "./ui-locale.mts";

const labels: Record<UILocale, string[]> = {
  "zh-CN": ["中国", "中国香港", "中国澳门", "中国台湾"],
  "zh-TW": ["中國", "中國香港", "中國澳門", "中國台灣"],
  "en-US": ["China", "Hong Kong, China", "Macao, China", "Taiwan, China"],
  "ja-JP": ["中国", "中国・香港", "中国・マカオ", "中国・台湾"],
  "fr-FR": ["Chine", "Hong Kong (Chine)", "Macao (Chine)", "Taïwan (Chine)"],
  "de-DE": ["China", "Hongkong (China)", "Macau (China)", "Taiwan (China)"],
  "es-ES": ["China", "Hong Kong (China)", "Macao (China)", "Taiwán (China)"],
  "ru-RU": ["Китай", "Гонконг (Китай)", "Макао (Китай)", "Тайвань (Китай)"],
};
const china = ["CN", "HK", "MO", "TW"];

test("249 unique ISO regions keep distinct codes, share the CN flag where required and have geographic centers", () => {
  assert.equal(countries.length, 249);
  assert.equal(new Set(countries.map(c => c.code)).size, 249);
  for (const { code, flagCode, lat, lng } of countries) {
    assert.match(code, /^[A-Z]{2}$/);
    assert.equal(getCountry(code.toLowerCase())?.code, code);
    assert.equal(flagCode, china.includes(code) ? "CN" : code);
    assert.ok(Math.abs(lat) <= 90 && Math.abs(lng) <= 180, code);
    assert.equal(findNearbyCountries(lat, lng, 1)[0].distanceKm, 0);
  }
  assert.equal(getCountry("419"), undefined);
  assert.equal(formatCountryDisplay("Legacy value", "zh-CN"), "Legacy value");
});

for (const locale of uiLocaleCodes) {
  test(`${locale} uses explicit China region labels and a locale-sorted directory`, () => {
    assert.deepEqual(china.map(code => formatCountryDisplay(code, locale)), labels[locale]);
    const all = searchCountries("", locale);
    assert.equal(all.length, countries.length);
    assert.deepEqual(all.slice(0, 4).map(c => c.code), china);
    const names = all.slice(4).map(c => formatCountryDisplay(c.code, locale));
    assert.deepEqual(names, [...names].sort(new Intl.Collator(locale).compare));
    for (const country of all) {
      const name = formatCountryDisplay(country.code, locale);
      assert.ok(searchCountries(name, locale).some(c => c.code === country.code), name);
    }
  });
}

test("country lookup prioritizes ISO codes, multilingual aliases and case-insensitive substrings", () => {
  for (const country of countries) {
    assert.deepEqual(searchCountries(" " + country.code.toLowerCase() + " ", "zh-CN"), [country]);
  }
  for (const [term, code] of [
    ["台湾", "TW"], ["台灣", "TW"], ["臺灣", "TW"], ["台湾省", "TW"], ["香港", "HK"], ["澳门", "MO"],
    ["中国", "CN"], ["中國", "CN"], ["日本", "JP"], ["hOnG KoNg", "HK"], ["macau", "MO"],
    ["Japan", "JP"], ["nited stAt", "US"], ["zhong guo", "CN"], ["xianggang", "HK"], ["AOMEN", "MO"],
    ["Ri Ben", "JP"], ["hanguo", "KR"], ["De Guo", "DE"], ["U.K.", "GB"], ["USA", "US"], ["UAE", "AE"],
  ]) assert.equal(searchCountries(term, "fr-FR")[0]?.code, code, term);
  assert.deepEqual(searchCountries("中国", "en-US").map(c => c.code), china);
  assert.equal(searchCountries("taïw", "zh-CN")[0]?.code, "TW");
  assert.deepEqual(searchCountries("zzzzz", "en-US"), []);
});

test("Haversine distances from Shanghai and Paris compare centers, not political boundaries", () => {
  const shanghai = findNearbyCountries(31.2, 121.5, 7);
  assert.deepEqual(shanghai.map(c => c.code), ["KR", "TW", "KP", "HK", "MO", "JP", "CN"]);
  assert.ok(Math.abs(shanghai[1].distanceKm - 836) < 1);
  const paris = findNearbyCountries(48.8, 2.3);
  assert.deepEqual(paris.slice(0, 7).map(c => c.code), ["BE", "FR", "LU", "JE", "GG", "NL", "CH"]);
  assert.ok(Math.abs(paris[1].distanceKm - 286) < 1);
  assert.deepEqual(findNearbyCountries(0, 0, 0), []);
  const acrossDateLine = findNearbyCountries(-16.58, -179.9, 1)[0];
  assert.equal(acrossDateLine.code, "FJ");
  assert.ok(acrossDateLine.distanceKm < 75);
});

test("map clicks and pins round trip at the poles, antimeridian and every region center", () => {
  assert.deepEqual(projectEquirectangular(0, 0, 720, 360), { x: 360, y: 180 });
  assert.deepEqual(unprojectPoint(0, 0, 720, 360), { lat: 90, lng: -180 });
  assert.deepEqual(unprojectPoint(720, 360, 720, 360), { lat: -90, lng: 180 });
  for (const { lat, lng } of countries) {
    const { x, y } = projectEquirectangular(lat, lng, 617, 308.5);
    const point = unprojectPoint(x, y, 617, 308.5);
    assert.ok(Math.abs(point.lat - lat) < 1e-9 && Math.abs(point.lng - lng) < 1e-9);
  }
});
