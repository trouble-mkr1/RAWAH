// shared mobile shell
window.Rawah = {
    context: null,
    async api(url, options = {}) {
        const headers = { ...(options.headers || {}) };
        if (options.body !== undefined) {
            headers['Content-Type'] = 'application/json';
        }
        if (options.method && !['GET', 'HEAD'].includes(options.method.toUpperCase())) {
            headers['X-CSRF-Token'] = this.context?.csrf || '';
        }
        const response = await fetch(url, {
            ...options,
            headers
        });
        if (response.status === 401) {
            location.replace('/login');
            throw new Error('Please sign in again');
        }
        const data = await response.json();
        if (!response.ok) {
            const error = new Error(data.error || 'Request failed');
            error.status = response.status;
            throw error;
        }
        return data;
    },
    showMessage(element, text, error = false) {
        element.textContent = text;
        element.className = 'message' + (error ? ' error' : '');
        element.hidden = !text;
    },
    has(key) {
        return this.context.user.is_manager || this.context.user.permissions.includes(key);
    }
};

async function initialize() {
    const ctx = await Rawah.api('/api/auth/me');
    Rawah.context = ctx;
    const nav = document.getElementById('navigation');
    const toggle = document.getElementById('menu-toggle');
    const backdrop = document.getElementById('menu-backdrop');

    function setMenu(open) {
        nav.hidden = !open;
        backdrop.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
    }

    toggle.addEventListener('click', () => setMenu(nav.hidden));
    backdrop.addEventListener('click', () => setMenu(false));
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !nav.hidden) {
            setMenu(false);
            toggle.focus();
        }
    });
    for (const page of ctx.pages) {
        const a = document.createElement('a');
        a.href = page.path;
        a.textContent = page.label;
        if (location.pathname === page.path) {
            a.classList.add('active');
            a.setAttribute('aria-current', 'page');
        }
        if (!page.allowed) {
            a.classList.add('locked');
            const lock = document.createElement('span');
            lock.className = 'lock-label';
            lock.textContent = 'Locked';
            a.append(lock);
        }
        nav.append(a);
    }
    const logout = document.createElement('button');
    logout.type = 'button';
    logout.textContent = 'Log out';
    logout.addEventListener('click', async () => {
        try {
            await Rawah.api('/api/auth/logout', { method: 'POST' });
            location.replace('/login');
        } catch (error) {
            Rawah.showMessage(document.getElementById('page-message'), error.message, true);
        }
    });
    nav.append(logout);
    const page = ctx.pages.find(item => item.path === location.pathname);
    if (!page?.allowed) {
        location.replace('/restricted');
        return;
    }
    document.getElementById('page-title').textContent = page.label;
    document.title = page.label + ' | RAWAH';
    document.getElementById('identity').textContent = 'Signed in as ' + ctx.user.full_name;
    if (page.path === '/dashboard') {
        document.getElementById('dashboard-section').hidden = false;
        document.getElementById('business-panel').hidden = !Rawah.has('dashboard');
        await window.RawahDashboardStock.init();
    } else if (page.path === '/stock') {
        document.getElementById('stock-section').hidden = false;
        document.getElementById('stock-panel').hidden = false;
        await window.RawahStock.init();
    } else if (page.path === '/delivery') {
        document.getElementById('delivery-section').hidden = false;
        await window.RawahDelivery.init();
    } else if (page.path === '/customers') {
        document.getElementById('customers-section').hidden = false;
        await window.RawahCustomers.init();
    } else if (page.path === '/production-cost') {
        document.getElementById('product-catalog-section').hidden = false;
        await window.RawahProductionExpenses.init();
    } else if (page.path === '/salary-expenses') {
        document.getElementById('operating-expense-section').hidden = false;
        await window.RawahOperatingExpenses.init();
    } else if (page.path === '/billing') {
        document.getElementById('billing-section').hidden = false;
        await window.RawahBilling.init();
    } else if (page.path === '/users') {
        document.getElementById('users-section').hidden = false;
        await window.RawahUsers.init();
    } else {
        document.getElementById('placeholder').hidden = false;
    }
}
document.addEventListener('DOMContentLoaded', () => {
    initialize().catch(error => {
        Rawah.showMessage(
            document.getElementById('page-message'),
            error.message,
            true
        );
    });
});
