// What the sandbox should show: an opaque origin, no storage, and no way out but the parent.
document.getElementById('origin').textContent = `origin: ${self.origin}`;

try {
    document.getElementById('storage').textContent = `storage: ${localStorage.length} keys (not sandboxed!)`;
} catch {
    document.getElementById('storage').textContent = 'storage: refused';
}

fetch('https://example.com').then(
    () => (document.getElementById('fetch').textContent = 'fetch: went out (not sandboxed!)'),
    () => (document.getElementById('fetch').textContent = 'fetch: refused')
);

let nextCall = 1;

window.addEventListener('message', ({ data }) => {
    if (data?.ruimte === 1) {
        document.getElementById('answer').textContent = data.ok ? data.value : data.error.message;
    }
});
document.getElementById('ask').addEventListener('click', () => {
    parent.postMessage({ ruimte: 1, id: nextCall++, method: 'now', args: [] }, '*');
});
