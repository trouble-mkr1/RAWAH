function cleanName(value) {
    if (typeof value !== 'string') {
        return null;
    }

    const name = value.trim().replace(/\s+/g, ' ');
    if (!name || name.length > 100 || name.includes('\u0000')) {
        return null;
    }

    return name;
}

function materialName(value) {
    const name = cleanName(value);
    const reserved = ['extra', 'water', 'gas', 'electricity'];
    return name && !reserved.includes(name.toLowerCase()) ? name : null;
}

function productDetailsFields(body) {
    const name = cleanName(body?.name);
    const size = body?.bottle_ml;

    if (!name || typeof size !== 'string' ||
        !/^[1-9]\d{0,4}$/.test(size) || Number(size) > 10000) {
        return null;
    }

    return { name, bottleMl: Number(size) };
}

function productFields(body) {
    const details = productDetailsFields(body);
    const rawMaterials = body?.materials;

    if (!details || !Array.isArray(rawMaterials) ||
        rawMaterials.length < 1 || rawMaterials.length > 30) {
        return null;
    }

    const materials = rawMaterials.map(materialName);
    if (materials.some(item => item === null) ||
        new Set(materials.map(item => item.toLowerCase())).size !== materials.length) {
        return null;
    }

    return {
        ...details,
        materials
    };
}

function materialFields(body) {
    const name = materialName(body?.name);

    if (!name || typeof body?.is_active !== 'boolean') {
        return null;
    }

    return {
        name,
        isActive: body.is_active
    };
}

module.exports = {
    cleanName,
    materialName,
    productFields,
    productDetailsFields,
    materialFields
};
