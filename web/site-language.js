const language = document.documentElement.lang;

export function siteText(ru, en) {
  return language === 'en' ? en : ru;
}

export function setSiteText(node, ru, en = ru) {
  const text = siteText(ru, en);
  if (node.textContent !== text) node.textContent = text;
}

export function setSiteLabel(node, ru, en) {
  const label = siteText(ru, en);
  node.setAttribute('aria-label', label);
  if (node.hasAttribute('title')) node.title = label;
}
