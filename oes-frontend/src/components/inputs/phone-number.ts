/**
 * Country calling codes and the helpers that split a phone value into country + local number
 * and join them back. A phone value stays one plain string ("+91 98765 43210"), so the forms,
 * validators and API payloads that already take a string keep working unchanged.
 */

export interface CountryCallingCode {
  /** ISO 3166-1 alpha-2 code; unique, so it tells apart countries that share a dial code. */
  iso: string;
  name: string;
  /** Digits after the "+", e.g. "91". */
  dial: string;
}

/** Countries that win when several share a dial code and nothing else picks one. */
const PRIMARY_FOR_SHARED_DIAL = new Set([
  'US',
  'RU',
  'GB',
  'AU',
  'IT',
  'NO',
  'FI',
  'MA',
  'RE',
  'GP',
  'CW',
]);

// prettier-ignore
const RAW: ReadonlyArray<readonly [iso: string, name: string, dial: string]> = [
  ['AF', 'Afghanistan', '93'], ['AX', 'Åland Islands', '358'], ['AL', 'Albania', '355'],
  ['DZ', 'Algeria', '213'], ['AS', 'American Samoa', '1684'], ['AD', 'Andorra', '376'],
  ['AO', 'Angola', '244'], ['AI', 'Anguilla', '1264'], ['AG', 'Antigua and Barbuda', '1268'],
  ['AR', 'Argentina', '54'], ['AM', 'Armenia', '374'], ['AW', 'Aruba', '297'],
  ['AU', 'Australia', '61'], ['AT', 'Austria', '43'], ['AZ', 'Azerbaijan', '994'],
  ['BS', 'Bahamas', '1242'], ['BH', 'Bahrain', '973'], ['BD', 'Bangladesh', '880'],
  ['BB', 'Barbados', '1246'], ['BY', 'Belarus', '375'], ['BE', 'Belgium', '32'],
  ['BZ', 'Belize', '501'], ['BJ', 'Benin', '229'], ['BM', 'Bermuda', '1441'],
  ['BT', 'Bhutan', '975'], ['BO', 'Bolivia', '591'], ['BQ', 'Caribbean Netherlands', '599'],
  ['BA', 'Bosnia and Herzegovina', '387'], ['BW', 'Botswana', '267'], ['BR', 'Brazil', '55'],
  ['IO', 'British Indian Ocean Territory', '246'], ['VG', 'British Virgin Islands', '1284'],
  ['BN', 'Brunei', '673'], ['BG', 'Bulgaria', '359'], ['BF', 'Burkina Faso', '226'],
  ['BI', 'Burundi', '257'], ['KH', 'Cambodia', '855'], ['CM', 'Cameroon', '237'],
  ['CA', 'Canada', '1'], ['CV', 'Cape Verde', '238'], ['KY', 'Cayman Islands', '1345'],
  ['CF', 'Central African Republic', '236'], ['TD', 'Chad', '235'], ['CL', 'Chile', '56'],
  ['CN', 'China', '86'], ['CX', 'Christmas Island', '61'], ['CC', 'Cocos (Keeling) Islands', '61'],
  ['CO', 'Colombia', '57'], ['KM', 'Comoros', '269'], ['CG', 'Congo', '242'],
  ['CD', 'Congo (DRC)', '243'], ['CK', 'Cook Islands', '682'], ['CR', 'Costa Rica', '506'],
  ['CI', "Côte d'Ivoire", '225'], ['HR', 'Croatia', '385'], ['CU', 'Cuba', '53'],
  ['CW', 'Curaçao', '599'], ['CY', 'Cyprus', '357'], ['CZ', 'Czechia', '420'],
  ['DK', 'Denmark', '45'], ['DJ', 'Djibouti', '253'], ['DM', 'Dominica', '1767'],
  ['DO', 'Dominican Republic', '1809'], ['EC', 'Ecuador', '593'], ['EG', 'Egypt', '20'],
  ['SV', 'El Salvador', '503'], ['GQ', 'Equatorial Guinea', '240'], ['ER', 'Eritrea', '291'],
  ['EE', 'Estonia', '372'], ['SZ', 'Eswatini', '268'], ['ET', 'Ethiopia', '251'],
  ['FK', 'Falkland Islands', '500'], ['FO', 'Faroe Islands', '298'], ['FJ', 'Fiji', '679'],
  ['FI', 'Finland', '358'], ['FR', 'France', '33'], ['GF', 'French Guiana', '594'],
  ['PF', 'French Polynesia', '689'], ['GA', 'Gabon', '241'], ['GM', 'Gambia', '220'],
  ['GE', 'Georgia', '995'], ['DE', 'Germany', '49'], ['GH', 'Ghana', '233'],
  ['GI', 'Gibraltar', '350'], ['GR', 'Greece', '30'], ['GL', 'Greenland', '299'],
  ['GD', 'Grenada', '1473'], ['GP', 'Guadeloupe', '590'], ['GU', 'Guam', '1671'],
  ['GT', 'Guatemala', '502'], ['GG', 'Guernsey', '44'], ['GN', 'Guinea', '224'],
  ['GW', 'Guinea-Bissau', '245'], ['GY', 'Guyana', '592'], ['HT', 'Haiti', '509'],
  ['HN', 'Honduras', '504'], ['HK', 'Hong Kong', '852'], ['HU', 'Hungary', '36'],
  ['IS', 'Iceland', '354'], ['IN', 'India', '91'], ['ID', 'Indonesia', '62'],
  ['IR', 'Iran', '98'], ['IQ', 'Iraq', '964'], ['IE', 'Ireland', '353'],
  ['IM', 'Isle of Man', '44'], ['IL', 'Israel', '972'], ['IT', 'Italy', '39'],
  ['JM', 'Jamaica', '1876'], ['JP', 'Japan', '81'], ['JE', 'Jersey', '44'],
  ['JO', 'Jordan', '962'], ['KZ', 'Kazakhstan', '7'], ['KE', 'Kenya', '254'],
  ['KI', 'Kiribati', '686'], ['XK', 'Kosovo', '383'], ['KW', 'Kuwait', '965'],
  ['KG', 'Kyrgyzstan', '996'], ['LA', 'Laos', '856'], ['LV', 'Latvia', '371'],
  ['LB', 'Lebanon', '961'], ['LS', 'Lesotho', '266'], ['LR', 'Liberia', '231'],
  ['LY', 'Libya', '218'], ['LI', 'Liechtenstein', '423'], ['LT', 'Lithuania', '370'],
  ['LU', 'Luxembourg', '352'], ['MO', 'Macao', '853'], ['MG', 'Madagascar', '261'],
  ['MW', 'Malawi', '265'], ['MY', 'Malaysia', '60'], ['MV', 'Maldives', '960'],
  ['ML', 'Mali', '223'], ['MT', 'Malta', '356'], ['MH', 'Marshall Islands', '692'],
  ['MQ', 'Martinique', '596'], ['MR', 'Mauritania', '222'], ['MU', 'Mauritius', '230'],
  ['YT', 'Mayotte', '262'], ['MX', 'Mexico', '52'], ['FM', 'Micronesia', '691'],
  ['MD', 'Moldova', '373'], ['MC', 'Monaco', '377'], ['MN', 'Mongolia', '976'],
  ['ME', 'Montenegro', '382'], ['MS', 'Montserrat', '1664'], ['MA', 'Morocco', '212'],
  ['MZ', 'Mozambique', '258'], ['MM', 'Myanmar', '95'], ['NA', 'Namibia', '264'],
  ['NR', 'Nauru', '674'], ['NP', 'Nepal', '977'], ['NL', 'Netherlands', '31'],
  ['NC', 'New Caledonia', '687'], ['NZ', 'New Zealand', '64'], ['NI', 'Nicaragua', '505'],
  ['NE', 'Niger', '227'], ['NG', 'Nigeria', '234'], ['NU', 'Niue', '683'],
  ['NF', 'Norfolk Island', '672'], ['KP', 'North Korea', '850'], ['MK', 'North Macedonia', '389'],
  ['MP', 'Northern Mariana Islands', '1670'], ['NO', 'Norway', '47'], ['OM', 'Oman', '968'],
  ['PK', 'Pakistan', '92'], ['PW', 'Palau', '680'], ['PS', 'Palestine', '970'],
  ['PA', 'Panama', '507'], ['PG', 'Papua New Guinea', '675'], ['PY', 'Paraguay', '595'],
  ['PE', 'Peru', '51'], ['PH', 'Philippines', '63'], ['PL', 'Poland', '48'],
  ['PT', 'Portugal', '351'], ['PR', 'Puerto Rico', '1787'], ['QA', 'Qatar', '974'],
  ['RE', 'Réunion', '262'], ['RO', 'Romania', '40'], ['RU', 'Russia', '7'],
  ['RW', 'Rwanda', '250'], ['BL', 'Saint Barthélemy', '590'], ['SH', 'Saint Helena', '290'],
  ['KN', 'Saint Kitts and Nevis', '1869'], ['LC', 'Saint Lucia', '1758'],
  ['MF', 'Saint Martin', '590'], ['PM', 'Saint Pierre and Miquelon', '508'],
  ['VC', 'Saint Vincent and the Grenadines', '1784'], ['WS', 'Samoa', '685'],
  ['SM', 'San Marino', '378'], ['ST', 'São Tomé and Príncipe', '239'], ['SA', 'Saudi Arabia', '966'],
  ['SN', 'Senegal', '221'], ['RS', 'Serbia', '381'], ['SC', 'Seychelles', '248'],
  ['SL', 'Sierra Leone', '232'], ['SG', 'Singapore', '65'], ['SX', 'Sint Maarten', '1721'],
  ['SK', 'Slovakia', '421'], ['SI', 'Slovenia', '386'], ['SB', 'Solomon Islands', '677'],
  ['SO', 'Somalia', '252'], ['ZA', 'South Africa', '27'], ['KR', 'South Korea', '82'],
  ['SS', 'South Sudan', '211'], ['ES', 'Spain', '34'], ['LK', 'Sri Lanka', '94'],
  ['SD', 'Sudan', '249'], ['SR', 'Suriname', '597'], ['SJ', 'Svalbard and Jan Mayen', '47'],
  ['SE', 'Sweden', '46'], ['CH', 'Switzerland', '41'], ['SY', 'Syria', '963'],
  ['TW', 'Taiwan', '886'], ['TJ', 'Tajikistan', '992'], ['TZ', 'Tanzania', '255'],
  ['TH', 'Thailand', '66'], ['TL', 'Timor-Leste', '670'], ['TG', 'Togo', '228'],
  ['TK', 'Tokelau', '690'], ['TO', 'Tonga', '676'], ['TT', 'Trinidad and Tobago', '1868'],
  ['TN', 'Tunisia', '216'], ['TR', 'Türkiye', '90'], ['TM', 'Turkmenistan', '993'],
  ['TC', 'Turks and Caicos Islands', '1649'], ['TV', 'Tuvalu', '688'],
  ['VI', 'U.S. Virgin Islands', '1340'], ['UG', 'Uganda', '256'], ['UA', 'Ukraine', '380'],
  ['AE', 'United Arab Emirates', '971'], ['GB', 'United Kingdom', '44'],
  ['US', 'United States', '1'], ['UY', 'Uruguay', '598'], ['UZ', 'Uzbekistan', '998'],
  ['VU', 'Vanuatu', '678'], ['VA', 'Vatican City', '39'], ['VE', 'Venezuela', '58'],
  ['VN', 'Vietnam', '84'], ['WF', 'Wallis and Futuna', '681'], ['EH', 'Western Sahara', '212'],
  ['YE', 'Yemen', '967'], ['ZM', 'Zambia', '260'], ['ZW', 'Zimbabwe', '263'],
];

export const COUNTRY_CALLING_CODES: readonly CountryCallingCode[] = RAW.map(
  ([iso, name, dial]) => ({
    iso,
    name,
    dial,
  }),
);

export const DEFAULT_PHONE_COUNTRY = 'IN';

const BY_ISO = new Map(COUNTRY_CALLING_CODES.map((country) => [country.iso, country]));

export function findCountry(iso: string): CountryCallingCode {
  return BY_ISO.get(iso) ?? (BY_ISO.get(DEFAULT_PHONE_COUNTRY) as CountryCallingCode);
}

/** Among countries with this dial code: the preferred one if it shares it, else the primary. */
function pickForDial(dial: string, preferred: CountryCallingCode): CountryCallingCode | undefined {
  if (preferred.dial === dial) return preferred;
  const matches = COUNTRY_CALLING_CODES.filter((country) => country.dial === dial);
  return matches.find((country) => PRIMARY_FOR_SHARED_DIAL.has(country.iso)) ?? matches[0];
}

export interface ParsedPhone {
  country: CountryCallingCode;
  /** What goes in the number box: the value without its country code. */
  local: string;
}

/**
 * Splits a phone value for display. "+91 98765 43210" (as this input writes it) splits at the
 * space; "+919876543210" (as the API stores it) splits on the longest known dial code. A value
 * with no "+" is a number entered before codes were picked, and shows whole under `fallbackIso`.
 */
export function parsePhone(value: string, fallbackIso: string): ParsedPhone {
  const fallback = findCountry(fallbackIso);
  // Only the start: a trailing space is one being typed between digit groups.
  const text = value.trimStart();
  if (!text.startsWith('+')) return { country: fallback, local: text };

  const spaced = /^\+(\d{1,4})\s+(.*)$/.exec(text);
  if (spaced) {
    const country = pickForDial(spaced[1] as string, fallback);
    if (country) return { country, local: spaced[2] as string };
  }

  const digits = text.slice(1).replace(/\D/g, '');
  for (let length = Math.min(4, digits.length); length >= 1; length -= 1) {
    const country = pickForDial(digits.slice(0, length), fallback);
    if (country) return { country, local: dropLeadingDigits(text.slice(1), length) };
  }
  // A "+" and digits that match no code yet, e.g. while "+9" is being typed.
  return { country: fallback, local: text };
}

/** "91-98765 43210" without its first 2 digits → "98765 43210". */
function dropLeadingDigits(text: string, count: number): string {
  let seen = 0;
  let index = 0;
  while (index < text.length && seen < count) {
    if (/\d/.test(text.charAt(index))) seen += 1;
    index += 1;
  }
  return text.slice(index).replace(/^[\s().-]+/, '');
}

/** Keeps the characters a local number can hold; a leading "+" means a full number was typed. */
export function sanitizeLocalNumber(raw: string): string {
  const cleaned = raw.replace(/[^\d\s().+-]/g, '').trimStart();
  return cleaned.replace(/\+/g, (plus, offset: number) => (offset === 0 ? plus : ''));
}

/**
 * Joins the picked country and the number box into the field's value. An empty number gives ""
 * so "required" still fires; a number typed with its own "+code" is kept as typed.
 */
export function formatPhone(country: CountryCallingCode, local: string): string {
  const number = sanitizeLocalNumber(local);
  if (number.trim() === '') return '';
  if (number.startsWith('+')) return number;
  return `+${country.dial} ${number}`;
}
