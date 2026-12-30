const box = document.getElementById('q')
const rows = [...document.querySelectorAll('main > table tbody tr')]
const update = () => {
  // People paste what's in their workflow, like "uses: actions/checkout@v7".
  const text = box.value.toLowerCase().replace(/^[\s-]*uses:/, '').replace(/['"]/g, '').replace(/[@#].*$/, '').trim()
  let shown = 0
  for (const row of rows) {
    const name = row.cells[0].textContent.toLowerCase()
    row.hidden = !(name.includes(text) || text.startsWith(name + '/'))
    if (!row.hidden) shown++
  }
  document.querySelector('main > table').hidden = !shown
  document.getElementById('empty').hidden = shown > 0
}
box.addEventListener('input', update)
update()
