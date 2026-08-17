export interface TimezoneData {
  iana: string;
  displayName: string;
  country: string;
  city: string;
  utcOffset: string;
  currencyCode: string;
  currencySymbol: string;
  locale: string;
  aliases: string[];
}

const KNOWN_TIMEZONES: Record<string, Partial<TimezoneData>> = {
  "Asia/Kolkata": {
    displayName: "🇮🇳 India (Asia/Kolkata)",
    country: "India",
    currencyCode: "INR",
    currencySymbol: "₹",
    locale: "en-IN",
    aliases: ["IST", "India", "Kolkata", "Asia/Kolkata"],
  },
  "Asia/Calcutta": {
    displayName: "🇮🇳 India (Asia/Calcutta)",
    country: "India",
    currencyCode: "INR",
    currencySymbol: "₹",
    locale: "en-IN",
    aliases: ["IST", "India", "Calcutta", "Asia/Calcutta"],
  },
  "Africa/Johannesburg": {
    displayName: "🇿🇦 South Africa (Africa/Johannesburg)",
    country: "South Africa",
    currencyCode: "ZAR",
    currencySymbol: "R",
    locale: "en-ZA",
    aliases: ["SAST", "South Africa", "Johannesburg", "Africa/Johannesburg"],
  },
  "America/New_York": {
    displayName: "🇺🇸 Eastern Time (America/New_York)",
    country: "United States",
    currencyCode: "USD",
    currencySymbol: "$",
    locale: "en-US",
    aliases: ["EST", "EDT", "ET", "USA", "United States", "New York", "America/New_York"],
  },
  "America/Los_Angeles": {
    displayName: "🇺🇸 Pacific Time (America/Los_Angeles)",
    country: "United States",
    currencyCode: "USD",
    currencySymbol: "$",
    locale: "en-US",
    aliases: ["PST", "PDT", "PT", "USA", "United States", "Los Angeles", "America/Los_Angeles"],
  },
  "America/Chicago": {
    displayName: "🇺🇸 Central Time (America/Chicago)",
    country: "United States",
    currencyCode: "USD",
    currencySymbol: "$",
    locale: "en-US",
    aliases: ["CST", "CDT", "CT", "USA", "United States", "Chicago", "America/Chicago"],
  },
  "Europe/London": {
    displayName: "🇬🇧 UK (Europe/London)",
    country: "United Kingdom",
    currencyCode: "GBP",
    currencySymbol: "£",
    locale: "en-GB",
    aliases: ["GMT", "BST", "UK", "United Kingdom", "Great Britain", "London", "Europe/London"],
  },
  "Europe/Paris": {
    displayName: "🇫🇷 France (Europe/Paris)",
    country: "France",
    currencyCode: "EUR",
    currencySymbol: "€",
    locale: "fr-FR",
    aliases: ["CET", "CEST", "France", "Paris", "Europe/Paris"],
  },
  "Europe/Berlin": {
    displayName: "🇩🇪 Germany (Europe/Berlin)",
    country: "Germany",
    currencyCode: "EUR",
    currencySymbol: "€",
    locale: "de-DE",
    aliases: ["CET", "CEST", "Germany", "Berlin", "Europe/Berlin"],
  },
  "Asia/Tokyo": {
    displayName: "🇯🇵 Japan (Asia/Tokyo)",
    country: "Japan",
    currencyCode: "JPY",
    currencySymbol: "¥",
    locale: "ja-JP",
    aliases: ["JST", "Japan", "Tokyo", "Asia/Tokyo"],
  },
  "Australia/Sydney": {
    displayName: "🇦🇺 Australia (Australia/Sydney)",
    country: "Australia",
    currencyCode: "AUD",
    currencySymbol: "$",
    locale: "en-AU",
    aliases: ["AEST", "AEDT", "Australia", "Sydney", "Australia/Sydney"],
  },
  "America/Toronto": {
    displayName: "🇨🇦 Canada (America/Toronto)",
    country: "Canada",
    currencyCode: "CAD",
    currencySymbol: "$",
    locale: "en-CA",
    aliases: ["EST", "EDT", "Canada", "Toronto", "America/Toronto"],
  },
  "Asia/Dubai": {
    displayName: "🇦🇪 UAE (Asia/Dubai)",
    country: "United Arab Emirates",
    currencyCode: "AED",
    currencySymbol: "د.إ",
    locale: "ar-AE",
    aliases: ["GST", "UAE", "United Arab Emirates", "Dubai", "Asia/Dubai"],
  },
  "Asia/Singapore": {
    displayName: "🇸🇬 Singapore (Asia/Singapore)",
    country: "Singapore",
    currencyCode: "SGD",
    currencySymbol: "$",
    locale: "en-SG",
    aliases: ["SGT", "Singapore", "Asia/Singapore"],
  },
  "Asia/Shanghai": {
    displayName: "🇨🇳 China (Asia/Shanghai)",
    country: "China",
    currencyCode: "CNY",
    currencySymbol: "¥",
    locale: "zh-CN",
    aliases: ["CST", "China", "Shanghai", "Beijing", "Asia/Shanghai"],
  },
  "Asia/Seoul": {
    displayName: "🇰🇷 South Korea (Asia/Seoul)",
    country: "South Korea",
    currencyCode: "KRW",
    currencySymbol: "₩",
    locale: "ko-KR",
    aliases: ["KST", "South Korea", "Korea", "Seoul", "Asia/Seoul"],
  },
  "America/Sao_Paulo": {
    displayName: "🇧🇷 Brazil (America/Sao_Paulo)",
    country: "Brazil",
    currencyCode: "BRL",
    currencySymbol: "R$",
    locale: "pt-BR",
    aliases: ["BRT", "BRST", "Brazil", "Sao Paulo", "America/Sao_Paulo"],
  },
  "America/Mexico_City": {
    displayName: "🇲🇽 Mexico (America/Mexico_City)",
    country: "Mexico",
    currencyCode: "MXN",
    currencySymbol: "$",
    locale: "es-MX",
    aliases: ["CST", "CDT", "Mexico", "Mexico City", "America/Mexico_City"],
  },
  "Europe/Moscow": {
    displayName: "🇷🇺 Russia (Europe/Moscow)",
    country: "Russia",
    currencyCode: "RUB",
    currencySymbol: "₽",
    locale: "ru-RU",
    aliases: ["MSK", "Russia", "Moscow", "Europe/Moscow"],
  },
};

function getFallbackCurrency(iana: string) {
  if (iana.startsWith("Europe/")) return { code: "EUR", sym: "€", loc: "fr-FR" };
  if (iana.startsWith("America/")) return { code: "USD", sym: "$", loc: "en-US" };
  if (iana.startsWith("Africa/")) return { code: "ZAR", sym: "R", loc: "en-ZA" };
  if (iana.startsWith("Australia/")) return { code: "AUD", sym: "$", loc: "en-AU" };
  if (iana.startsWith("Pacific/")) return { code: "AUD", sym: "$", loc: "en-AU" };
  if (iana.startsWith("Asia/")) return { code: "JPY", sym: "¥", loc: "ja-JP" };
  return { code: "USD", sym: "$", loc: "en-US" };
}

function getOffsetString(iana: string) {
  try {
    const formatter = new Intl.DateTimeFormat("en-US", { timeZone: iana, timeZoneName: "shortOffset" });
    const parts = formatter.formatToParts(new Date());
    const offsetPart = parts.find(p => p.type === "timeZoneName")?.value;
    if (offsetPart) {
      if (offsetPart === "GMT") return "+00:00";
      let offset = offsetPart.replace("GMT", "");
      const sign = offset.startsWith("-") ? "-" : "+";
      let timeStr = offset.replace(/[+-]/, "");
      if (!timeStr.includes(":")) timeStr += ":00";
      const [h, m] = timeStr.split(":");
      return `${sign}${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
    }
  } catch (e) {
    // Ignore error
  }
  return "+00:00";
}

function buildMasterTimezones(): TimezoneData[] {
  const ianas = (Intl as any).supportedValuesOf("timeZone");
  return ianas.map((iana: string) => {
    const known = KNOWN_TIMEZONES[iana];
    const parts = iana.split("/");
    const city = parts.length > 1 ? parts[parts.length - 1].replace(/_/g, " ") : iana;
    const country = parts.length > 1 ? parts[0] : "";
    const offset = getOffsetString(iana);

    if (known) {
      return {
        iana,
        displayName: known.displayName || `${city} (UTC${offset})`,
        country: known.country || country,
        city,
        utcOffset: known.utcOffset || offset,
        currencyCode: known.currencyCode!,
        currencySymbol: known.currencySymbol!,
        locale: known.locale!,
        aliases: known.aliases || [],
      };
    }

    const fallback = getFallbackCurrency(iana);

    return {
      iana,
      displayName: `${city} (${iana})`,
      country,
      city,
      utcOffset: offset,
      currencyCode: fallback.code,
      currencySymbol: fallback.sym,
      locale: fallback.loc,
      aliases: [],
    };
  });
}

export const MASTER_TIMEZONES = buildMasterTimezones();
