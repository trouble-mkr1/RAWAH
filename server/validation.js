function normalizeUsername(value) {
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function validUsername(value) {
    return typeof value === 'string' && /^[a-z0-9_.-]{3,40}$/.test(value);
}

function validPassword(value) {
    return typeof value === 'string' &&
        value.length >= 12 &&
        Buffer.byteLength(value, 'utf8') <= 72;
}

function normalizeName(value) {
    return typeof value === 'string' ? value.trim() : '';
}

module.exports = {
    normalizeUsername,
    validUsername,
    validPassword,
    normalizeName
};
