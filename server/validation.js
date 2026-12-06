function normalizeName(value) {
    return typeof value === 'string' ? value.trim() : '';    
}

module.exports = {
    normalizeUsername,
    validUsername,
    validPassword,
    normalizeName
};

