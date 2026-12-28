import {
  AsYouType, getCountries, getCountryCallingCode, parsePhoneNumberFromString, validatePhoneNumberLength, type CountryCode,
} from "libphonenumber-js/min";

export type { CountryCode };

export interface PhoneValue {
  country: CountryCode;
  /** As shown in the field, in the country's own format. */
  number: string;
}

const FIRST: CountryCode[] = ["US", "BR"];

export const callingCode = (country: CountryCode) => `+${getCountryCallingCode(country)}`;
const digitsOf = (value: string) => value.replace(/\D/g, "");

export function defaultCountry(language: string, locales: readonly string[] = []): CountryCode {
  return language === "pt" || locales.some((locale) => /-BR$/i.test(locale)) ? "BR" : "US";
}

/** The two main countries first, then every other one by its name in the person's language. */
export function listCountries(language: string) {
  const names = new Intl.DisplayNames([language], { type: "region" });
  const all = getCountries().map((code) => ({ code, name: names.of(code) ?? code }));
  return {
    first: FIRST.map((code) => all.find((country) => country.code === code)!),
    others: all.filter(({ code }) => !FIRST.includes(code)).sort((a, b) => a.name.localeCompare(b.name, language)),
  };
}

export function formatPhone(country: CountryCode, value: string): PhoneValue {
  return { country, number: new AsYouType(country).input(digitsOf(value)) };
}

/** Keeps what was typed when it can still be a number of the new country. */
export function changeCountry({ number }: PhoneValue, country: CountryCode): PhoneValue {
  const fits = !number.startsWith("+") && validatePhoneNumberLength(digitsOf(number), country) !== "TOO_LONG";
  return formatPhone(country, fits ? number : "");
}

/** What the field shows after the person typed or pasted `typed`. */
export function editPhone(previous: PhoneValue, typed: string): PhoneValue {
  const digits = digitsOf(typed);
  const international = typed.trimStart().startsWith("+");
  const tooLong = !international && validatePhoneNumberLength(digits, previous.country) === "TOO_LONG";
  // A full number brings its own country, with the "+" or pasted without it.
  if (international || (tooLong && digits.startsWith(getCountryCallingCode(previous.country)))) {
    const parsed = parsePhoneNumberFromString(`+${digits}`);
    if (parsed?.isPossible()) {
      const sameCode = parsed.countryCallingCode === getCountryCallingCode(previous.country);
      const country = parsed.country ?? (sameCode ? previous.country : getCountries().find((code) => getCountryCallingCode(code) === parsed.countryCallingCode));
      if (country) return formatPhone(country, parsed.nationalNumber);
    }
    if (international) return { ...previous, number: `+${digits}`.slice(0, 16) };
  }
  return tooLong ? previous : formatPhone(previous.country, digits);
}

/** "+5511988887777", or null while the number is incomplete. */
export function phoneToE164({ country, number }: PhoneValue): string | null {
  const parsed = parsePhoneNumberFromString(number, country);
  return parsed?.isPossible() ? parsed.number : null;
}

/** An example of the country's format for the empty field. */
export function phonePlaceholder(country: CountryCode): string {
  if (country === "US") return "(555) 123-4567";
  if (country === "BR") return "(11) 98888-7777";
  return "";
}
