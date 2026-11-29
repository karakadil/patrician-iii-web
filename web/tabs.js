const tabs = Array.from(document.querySelectorAll('.tabs [role="tab"]'));

function select(tab) {
  for (const item of tabs) {
    const active = item === tab;
    item.setAttribute('aria-selected', String(active));
    item.tabIndex = active ? 0 : -1;
    document.getElementById(item.getAttribute('aria-controls')).hidden = !active;
  }
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => select(tab));
  tab.addEventListener('keydown', event => {
    const next = {Home:0, End:tabs.length-1, ArrowRight:(index+1)%tabs.length,
      ArrowLeft:(index+tabs.length-1)%tabs.length}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(tabs[next]);
    tabs[next].focus();
  });
}
