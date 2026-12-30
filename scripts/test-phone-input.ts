import assert from "node:assert/strict";
import { callingCode, changeCountry, DEFAULT_PHONE_COUNTRY, editPhone, formatPhone, listCountries, phoneToE164, type CountryCode } from "../client/src/lib/phone.js";

/** Types one character at a time, as a person does. */
function type(country: CountryCode, text: string) {
  let value = formatPhone(country, "");
  for (const character of text) value = editPhone(value, value.number + character);
  return value;
}

assert.equal(type("US", "5083013010").number, "(508) 301-3010");
assert.equal(type("BR", "11988887777").number, "(11) 98888-7777");
assert.equal(type("BR", "1133334444").number, "(11) 3333-4444");
assert.equal(phoneToE164(type("US", "5083013010")), "+15083013010");
assert.equal(phoneToE164(type("BR", "11988887777")), "+5511988887777");
assert.equal(phoneToE164(type("GB", "07911123456")), "+447911123456");
assert.equal(phoneToE164(type("US", "508301")), null);
assert.equal(type("US", "50830130109").number, "(508) 301-3010", "extra digits are ignored");

// A full number, typed or pasted, brings its country.
assert.deepEqual(type("US", "+5511988887777"), { country: "BR", number: "(11) 98888-7777" });
assert.deepEqual(editPhone(formatPhone("US", ""), "+55 11 98888-7777"), { country: "BR", number: "(11) 98888-7777" });
assert.equal(phoneToE164(editPhone(formatPhone("BR", ""), "5511988887777")), "+5511988887777");
assert.equal(phoneToE164(editPhone(formatPhone("US", ""), "15083013010")), "+15083013010");
assert.equal(editPhone(formatPhone("BR", ""), "+351 912 345 678").country, "PT");

assert.equal(changeCountry(type("US", "1198888"), "BR").number, "(11) 98888");
assert.equal(changeCountry(type("BR", "11988887777"), "PT").number, "");

assert.equal(DEFAULT_PHONE_COUNTRY, "US");
assert.equal(callingCode(DEFAULT_PHONE_COUNTRY), "+1");
for (const language of ["pt", "en", "es"]) {
  const { first, others } = listCountries(language);
  assert.deepEqual(first.map(({ code }) => code), [DEFAULT_PHONE_COUNTRY, "BR"]);
  assert.deepEqual(first.map(({ code }) => callingCode(code)), ["+1", "+55"]);
  assert.ok(others.length > 200);
  assert.ok(!others.some(({ code }) => code === "US" || code === "BR"));
}
assert.deepEqual(listCountries("pt").first.map(({ name }) => name), ["Estados Unidos", "Brasil"]);
console.log("PASS phone input: US default, Brazil second, mask, country detection and E.164");
