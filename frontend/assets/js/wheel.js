// Shared wheel renderer. All 10 visual segments remain equal (36 degrees each).
// Winning odds are configured separately and enforced by the backend weighted picker.
const COLORS = ['#E0322E', '#1c1c20', '#F5841F', '#D4AF37', '#E0322E', '#1c1c20', '#F5841F', '#D4AF37', '#E0322E', '#1c1c20'];
const SEGMENT_COUNT = 10;
const SEGMENT_ANGLE = 360 / SEGMENT_COUNT;

function peso(n) {
	return '₱' + Number(n).toLocaleString('en-US');
}

function normalizedProbabilities(prizes, probabilities) {
	if (Array.isArray(probabilities) && probabilities.length === prizes.length) return probabilities.map(Number);
	return Array(prizes.length).fill(100 / prizes.length);
}

// Kept as a shared helper for existing display recovery code. Geometry is always equal.
function segmentBounds(index, _configuredProbabilities) {
	return {
		start: index * SEGMENT_ANGLE,
		width: SEGMENT_ANGLE
	};
}

function drawWheel(cv, prizes, rot, _configuredProbabilities, showSegmentNumbers = false) {
	const s = cv.width,
		c = s / 2,
		r = c - 14,
		ctx = cv.getContext('2d');
	ctx.clearRect(0, 0, s, s);
	ctx.save();
	ctx.translate(c, c);
	ctx.beginPath();
	ctx.arc(0, 0, r + 12, 0, 7);
	ctx.fillStyle = '#d4af37';
	ctx.fill();
	ctx.rotate(rot * Math.PI / 180);

	const width = (Math.PI * 2) / prizes.length;
	prizes.forEach((prize, i) => {
		const st = i * width - Math.PI / 2,
			en = st + width;
		ctx.beginPath();
		ctx.moveTo(0, 0);
		ctx.arc(0, 0, r, st, en);
		ctx.closePath();
		ctx.fillStyle = COLORS[i % COLORS.length];
		ctx.fill();
		ctx.strokeStyle = '#f7e7b4';
		ctx.lineWidth = 3;
		ctx.stroke();

		ctx.save();
		ctx.rotate(st + width / 2);
		ctx.textAlign = 'right';
		ctx.fillStyle = (i % 4 === 3) ? '#2b1d00' : '#fff';
		ctx.font = 'bold ' + Math.round(s * 0.052) + 'px Segoe UI,Arial';
		ctx.textBaseline = 'middle';
		ctx.fillText(peso(prize), r - s * 0.04, 0);
		// Segment numbers are shown only in the admin configuration preview.
		if (showSegmentNumbers) {
			ctx.textAlign = 'center';
			ctx.fillStyle = '#f7e7b4';
			ctx.font = '800 ' + Math.round(s * 0.035) + 'px Segoe UI,Arial';
			ctx.shadowColor = '#000';
			ctx.shadowBlur = s * 0.008;
			ctx.fillText(String(i + 1).padStart(2, '0'), r * 0.57, 0);
		}
		ctx.restore();
	});
	ctx.restore();

	ctx.save();
	ctx.translate(c, c);
	const g = ctx.createRadialGradient(0, 0, 5, 0, 0, s * 0.09);
	g.addColorStop(0, '#fff3c4');
	g.addColorStop(1, '#8a6a14');
	ctx.beginPath();
	ctx.arc(0, 0, s * 0.09, 0, 7);
	ctx.fillStyle = g;
	ctx.fill();
	ctx.strokeStyle = '#fff';
	ctx.lineWidth = 4;
	ctx.stroke();
	ctx.restore();

	ctx.save();
	ctx.translate(c, 6);
	ctx.beginPath();
	ctx.moveTo(-s * 0.04, 0);
	ctx.lineTo(s * 0.04, 0);
	ctx.lineTo(0, s * 0.09);
	ctx.closePath();
	ctx.fillStyle = '#fff';
	ctx.shadowColor = '#000';
	ctx.shadowBlur = 10;
	ctx.fill();
	ctx.strokeStyle = '#E0322E';
	ctx.lineWidth = 5;
	ctx.stroke();
	ctx.restore();
}

// Rotate the selected equal-sized segment's center under the fixed top pointer.
// The configured probability intentionally does not affect the wheel geometry.
function targetRotation(cur, seg, _configuredProbabilities) {
	const jitter = (Math.random() - .5) * SEGMENT_ANGLE * 0.6;
	const base = 360 - (seg * SEGMENT_ANGLE + SEGMENT_ANGLE / 2) + jitter;
	let target = Math.floor(cur / 360) * 360 + base;
	while (target < cur + 360 * 6) target += 360;
	return target;
}

// Return the equal-sized segment currently aligned with the top pointer.
function segmentAtPointer(rotation, configuredProbabilities) {
	const count = Array.isArray(configuredProbabilities) && configuredProbabilities.length ?
		configuredProbabilities.length :
		SEGMENT_COUNT;
	const angle = ((360 - (rotation % 360)) % 360 + 360) % 360;
	return Math.min(count - 1, Math.floor(angle / (360 / count)));
}