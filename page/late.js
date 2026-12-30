const notice = document.getElementById('late')
const hours = notice ? Math.floor((Date.now() - Date.parse(notice.dataset.checked)) / 3_600_000) : 0
if (hours >= 2) {
  const age = hours < 48 ? `${hours} hours` : `${Math.floor(hours / 24)} days`
  notice.textContent = `The last check was ${age} ago. We aim for one every hour, so recent changes may be missing here.`
  notice.hidden = false
}
