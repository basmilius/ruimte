/* The bodies of the default `Spinner` of ADE CORE. */
const BODIES = [
    { phase: 0, radius: 4.4 },
    { phase: 0.5, radius: 3.3 }
];

/*
 * The `Spinner` of ADE CORE without React, which would bring the whole library into this script. Its look and its
 * loop are in the stylesheet of the page, reduced motion included. A test holds it against the component.
 */
export function drawSpinner(size: number, label: string): HTMLElement {
    const spinner = document.createElement('span');
    const circles = BODIES.map(
        ({ phase, radius }) => `<circle class="spinner-body" cx="12" cy="12" r="${radius}" style="--spinner-phase: ${phase};"></circle>`
    );

    spinner.className = 'spinner';
    spinner.dataset.variant = 'default';
    spinner.style.setProperty('--spinner-size', `${size}px`);
    spinner.setAttribute('role', 'img');
    spinner.setAttribute('aria-label', label);
    spinner.innerHTML = `<svg class="spinner-orbit" viewBox="0 0 24 24" fill="currentColor"><g class="spinner-plane">${circles.join('')}</g></svg>`;

    return spinner;
}
