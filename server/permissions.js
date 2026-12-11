// One canonical list of page and section permissions.
const PERMISSIONS = Object.freeze([
    {
        key: 'dashboard',
        label: 'Dashboard — business and Stock Summary'
    },
    {
        key: 'stock',
        label: 'Production & Stock — manage stock'
    },
    {
        key: 'delivery',
        label: 'Line Sales / Delivery'
    },
    {
        key: 'customers',
        label: 'Customers'
    },
    {
        key: 'production_cost',
        label: 'Production Cost'
    },
    {
        key: 'salary_expenses',
        label: 'Salary, Rent & Food'
    },
    {
        key: 'billing',
        label: 'Billing'
    },
    {
        key: 'analysis',
        label: 'Monthly Analysis'
    }
]);
const KEYS = PERMISSIONS.map(p => p.key);
const PAGES = Object.freeze([
    {
        path: '/dashboard',
        label: 'Dashboard',
        any: ['dashboard']
    },
    {
        path: '/stock',
        label: 'Production & Stock',
        any: ['stock']
    },

    {
        path: '/delivery',
        label: 'Line Sales',
        any: ['delivery']
    },
    {
        path: '/customers',
        label: 'Customers',
        any: ['customers']
    },
    {
        path: '/production-cost',
        label: 'Production Cost',
        any: ['production_cost']
    },
    {
        path: '/salary-expenses',
        label: 'Salary, Rent & Food',
        any: ['salary_expenses']
    },
    {
        path: '/billing',
        label: 'Billing',
        any: ['billing']
    },
    {
        path: '/analysis',
        label: 'Monthly Analysis',
        any: ['analysis']
    },
    {
        path: '/users',
        label: 'Manage Users',
        managerOnly: true
    }
]);

function hasPermission(user, key) {
    return Boolean(user && KEYS.includes(key) && (user.is_manager ||
         (Array.isArray(user.permissions) && user.permissions.includes(key)))
        );
}

function canOpen(user, page) {
    return Boolean(user && (page.managerOnly ? user.is_manager : page.any.some(key => hasPermission(user, key))));
}

function landingPage(user) {
    return PAGES.find(page => canOpen(user, page))?.path || '/restricted';
}

function validPermissions(value) {
    return Array.isArray(value) &&
        value.length > 0 &&
        value.every(key => typeof key === 'string' && KEYS.includes(key)) &&
        new Set(value).size === value.length;
}

module.exports = {
    PERMISSIONS,
    KEYS,
    PAGES,
    hasPermission,
    canOpen,
    landingPage,
    validPermissions
};
