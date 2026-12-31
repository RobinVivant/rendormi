/** The night screen at the top of the page: what a parent presses at 3 am, and whose window lights up. Nothing is sent, nothing is kept. */
const el = (id) => document.getElementById(id), sky = el('ciel'), awake = el('reveille'), asleep = el('rendormi')
function night(state, said, told) {
  sky.dataset.nuit = state
  el('dit').textContent = said
  el('bulle').replaceChildren(...told)
  awake.className = state === 'eveil' ? '' : 'next'
  asleep.className = state === 'eveil' ? 'next' : ''
}
const link = (href, text) => Object.assign(document.createElement('a'), { href, textContent: text })
awake.addEventListener('click', () => night('eveil', 'Noté 03:10, réveillé', ['La lumière s’allume chez eux. Ils ont vos mots sous les yeux, et vous dormez. Il s’apaise ? Appuyez sur « Rendormi ».']))
asleep.addEventListener('click', () => {
  if (sky.dataset.nuit !== 'eveil') return el('bulle').replaceChildren('Pour l’instant, il dort. Appuyez d’abord sur « Réveillé ».')
  night('calme', 'Noté 03:24, rendormi', ['C’est tout, la nuit est notée. ', link('#nuit', 'Voir ce que vous en saurez au réveil')])
})

/** The stars come out wherever the sky is free: never on a word, a button or the moon, whatever the width. */
const comeOut = () => {
  const taken = [...document.querySelectorAll('header > a, header > button, header nav, .ciel h1, .lead, .choix > a, .lune')].map((e) => e.getBoundingClientRect())
  for (const star of document.querySelectorAll('.etoiles circle')) {
    const { x, y } = star.getBoundingClientRect()
    star.classList.toggle('luit', !taken.some((t) => x > t.left - 14 && x < t.right + 8 && y > t.top - 12 && y < t.bottom + 6))
  }
}
new ResizeObserver(comeOut).observe(sky)
// The words take their final place with their own letters.
document.fonts.ready.then(comeOut)
