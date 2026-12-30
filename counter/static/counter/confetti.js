const confetti = document.getElementById("milestone-confetti");

if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    confetti.remove();
} else {
    const colors = ["#e86b45", "#f7ba41", "#6db790", "#9170bf", "#4b9fc5"];

    for (let index = 0; index < 48; index++) {
        const piece = document.createElement("span");
        piece.style.left = `${Math.random() * 100}%`;
        piece.style.backgroundColor = colors[index % colors.length];
        confetti.append(piece);

        const drift = (Math.random() - 0.5) * 28;
        const spin = (Math.random() - 0.5) * 1400;
        piece.animate([
            { transform: "translate(0, 0) rotate(0deg)", opacity: 1 },
            { transform: `translate(${drift}vw, 110vh) rotate(${spin}deg)`, opacity: 0.6 },
        ], {
            duration: 1100 + Math.random() * 700,
            delay: Math.random() * 350,
            easing: "ease-in",
            fill: "both",
        });
    }

    const removeConfetti = () => confetti.remove();
    window.setTimeout(removeConfetti, 2200);
    window.addEventListener("pagehide", removeConfetti, { once: true });
}
