const origin = 'https://pat3.online';
const urls = {ru: origin + '/', en: origin + '/eng'};
const copy = {
  ru: {
    title: 'Patrician III — играть в браузере',
    description: 'Играйте в Patrician III: Rise of the Hanse в браузере с файлами GOG 1.1. Русский и английский языки, перенос сохранений и памятка по управлению.',
    edition: 'Неофициальная браузерная версия',
    locale: 'ru_RU',
  },
  en: {
    title: 'Patrician III — Play in your browser',
    description: 'Play Patrician III: Rise of the Hanse in your browser with the GOG 1.1 game files. Includes English and Russian, save transfers, and a controls guide.',
    edition: 'Unofficial browser edition',
    locale: 'en_GB',
  },
};

const escape = text => text.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');

function metadata(language) {
  const {title, description, edition, locale} = copy[language];
  const other = language === 'ru' ? 'en' : 'ru';
  const url = urls[language];
  const image = origin + '/cover.png';
  const website = origin + '/#website';
  const game = origin + '/#game';
  const name = 'Patrician III: Rise of the Hanse';
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {'@type': 'WebSite', '@id': website, url: urls.ru, name: 'Patrician III Web', inLanguage: ['ru','en']},
      {'@type': 'WebPage', '@id': url + '#webpage', url, name: title, description, inLanguage: language,
        isPartOf: {'@id': website}, mainEntity: {'@id': game}},
      {'@type': 'VideoGame', '@id': game, name, description, image, inLanguage: ['ru','en'],
        gameEdition: edition, gamePlatform: 'Web browser', playMode: 'https://schema.org/SinglePlayer'},
    ],
  };

  return [
    `<title>${escape(title)}</title>`,
    `<meta name="description" content="${escape(description)}">`,
    `<link rel="canonical" href="${url}">`,
    `<link rel="alternate" hreflang="ru" href="${urls.ru}">`,
    `<link rel="alternate" hreflang="en" href="${urls.en}">`,
    `<link rel="alternate" hreflang="x-default" href="${urls.ru}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Patrician III Web">',
    `<meta property="og:title" content="${escape(title)}">`,
    `<meta property="og:description" content="${escape(description)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:locale" content="${locale}">`,
    `<meta property="og:locale:alternate" content="${copy[other].locale}">`,
    `<meta property="og:image" content="${image}">`,
    '<meta property="og:image:width" content="2182">',
    '<meta property="og:image:height" content="1166">',
    `<meta property="og:image:alt" content="${escape(name)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<script type="application/ld+json">${JSON.stringify(schema).replaceAll('<','\\u003c')}</script>`,
  ].join('\n');
}

export function renderSitePage(template, language) {
  const isEnglish = language === 'en';
  return template
    .replace('<html lang="ru">', `<html lang="${language}">`)
    .replace('<!-- SITE_METADATA -->', (isEnglish ? '<base href="/">\n' : '') + metadata(language))
    .replace(/(<a [^>]+data-site-language=")(ru|en)(")/g,
      (_, start, code, end) => start + code + end + (code === language ? ' aria-current="page"' : ''))
    // Translatable elements in the launcher template contain plain text.
    .replace(/ data-en="([^"]*)"([^>]*>)([^<]*)/g,
      (_, english, markup, russian) => markup + (isEnglish ? english : russian))
    .replace(/([a-z-]+)="([^"]*)" data-en-label="([^"]*)"( title="[^"]*")?/g,
      (_, attribute, russian, english, title) => {
        const label = isEnglish ? english : russian;
        return `${attribute}="${label}"${title ? ` title="${label}"` : ''}`;
      });
}
