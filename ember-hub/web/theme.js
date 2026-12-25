// Before the first paint, so the page does not flash. A file of its own: the hosted hub allows no inline script.
document.documentElement.dataset.theme = localStorage.getItem('eh.theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
