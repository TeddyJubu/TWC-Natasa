// The map's two marks, on the map and in its legend: the canvas's four-pointed sparkle and its pin, each in a box of its own.
export const Star = () => <svg viewBox="-8 -8 16 16" className="mstar" aria-hidden><path d="M0-7Q1.1-1.1 7 0Q1.1 1.1 0 7Q-1.1 1.1-7 0Q-1.1-1.1 0-7Z" /></svg>;
export const Pin = () => <svg viewBox="-10 -26 20 27" className="mpin" aria-hidden><path d="M0 0c-6-7-9-11-9-15a9 9 0 1 1 18 0c0 4-3 8-9 15z" /><circle cy="-15" r="3.4" /></svg>;
