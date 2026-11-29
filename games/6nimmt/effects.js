const particles = ['#ff7043', '#ffda79', '#fff'];

export function effect(row, { penalty }, landing) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const exploding = penalty > 0 && !landing;
  const target = landing ? row.querySelector('.fresh') : row;
  if (!target) return;
  const rect = target.getBoundingClientRect();
  const left = `${rect.left + rect.width / 2}px`;
  const top = `${rect.top + rect.height / 2}px`;

  function effectNode(tag, kind, duration) {
    const node = document.createElement(tag);
    node.className = `fx ${kind}`;
    node.setAttribute('aria-hidden', 'true');
    Object.assign(node.style, { left, top });
    document.body.append(node);
    setTimeout(() => node.remove(), duration);
    return node;
  }

  if (exploding) {
    effectNode('div', 'boom', 900).textContent = `💥 +${penalty}점`;
    row.querySelectorAll('.card').forEach((card, index) => {
      card.style.setProperty('--dx', `${(index - 2) * 30}px`);
      card.style.setProperty('--rot', `${(index - 2) * 35}deg`);
      card.classList.add('shatter');
    });
  }

  for (let index = 0; index < (exploding ? 28 : 9); index++) {
    const particle = effectNode('i', 'spark', 700);
    const angle = Math.random() * 2 * Math.PI;
    const distance = (exploding ? 110 : 35) * (.4 + Math.random());
    particle.style.setProperty('--x', `${Math.cos(angle) * distance}px`);
    particle.style.setProperty('--y', `${Math.sin(angle) * distance}px`);
    particle.style.setProperty('--particle', exploding ? particles[index % particles.length] : '#ffda79');
  }
}
