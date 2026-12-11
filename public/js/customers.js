// this will contain customer details, acc details and a readable transaction history

window.RawahCustomers = (() => {
    const get = id => document.getElementById(id);
    const state = {
        listPage: 1,
        historyPage: 1,
        search: '',
        filter: 'all',
        customerId: null,
        listRequest: 0,
        profileRequest: 0,
        historyRequest: 0
    };

    function today() {
        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).formatToParts(new Date());
        const part = type => parts.find(item => item.type === type).value;
        return part('year') + '-' + part('month') + '-' + part('day');
    }

    function money(value) {
        return new Intl.NumberFormat('en-IN', {
            style: 'currency',
            currency: 'INR'
        }).format(Number(value));
    }

    function element(tag, text, className = '') {
        const node = document.createElement(tag);
        node.textContent = text;
        node.className = className;
        return node;
    }

    function balanceInfo(value) {
        const amount = Number(value);

        if (amount > 0) {
            return { label: 'Pending: ' + money(amount), style: 'pending' };
        }
        if (amount < 0) {
            return { label: 'Advance: ' + money(-amount), style: 'credit' };
        }
        return { label: 'Settled: ' + money(0), style: 'settled' };
    }

    function formFields(form) {
        return {
            shop_name: form.elements.shop_name.value,
            phone: form.elements.phone.value,
            address: form.elements.address.value,
            default_rate: form.elements.default_rate.value
        };
    }

    function pagination(prefix, page, hasMore) {
        const history = prefix === 'history';
        const container = history ? 'customer-history-pages' : 'customer-list-pages';
        get(container).hidden = page === 1 && !hasMore;
        get(prefix + '-page-number').textContent = 'Page ' + page;
        get(prefix + '-previous').disabled = page === 1;
        get(prefix + '-next').disabled = !hasMore;
    }

    async function loadList() {
        const request = ++state.listRequest;
        const list = get('customer-list');
        const message = get('customer-list-message');
        const params = new URLSearchParams({
            page: String(state.listPage),
            search: state.search,
            filter: state.filter
        });

        list.replaceChildren();
        get('customer-list-pages').hidden = true;
        Rawah.showMessage(message, 'Loading shops...');

        try {
            const result = await Rawah.api('/api/customers?' + params.toString());
            if (request !== state.listRequest) {
                return;
            }

            Rawah.showMessage(message, '');
            if (!result.customers.length) {
                list.append(element('p', 'No shops found.', 'muted customer-spaced'));
            }

            for (const customer of result.customers) {
                const balance = balanceInfo(customer.balance);
                const card = element('button', '', 'customer-card ' + balance.style);
                card.type = 'button';
                card.append(element('strong', customer.shop_name));
                card.append(element('span', customer.address || 'No address', 'muted'));
                if (customer.phone) {
                    card.append(element('span', customer.phone, 'muted'));
                }
                card.append(element('span', 'Grape rate: ' + (customer.default_rate == null ? 'Not set' : money(customer.default_rate)), 'muted'));
                card.append(element('span', balance.label, 'customer-balance ' + balance.style));
                if (!customer.is_active) {
                    card.append(element('span', 'Inactive shop', 'muted'));
                }
                card.addEventListener('click', () => openProfile(customer.id));
                list.append(card);
            }
            pagination('customer', result.page, result.has_more);
        } catch (error) {
            if (request === state.listRequest) {
                Rawah.showMessage(message, error.message, true);
            }
        }
    }

    function addMetric(label, value, style = '') {
        const card = element('div', '', 'customer-metric');
        card.append(element('span', label, 'muted'));
        card.append(element('strong', value, style));
        get('customer-metrics').append(card);
    }

    function renderProfile(customer) {
        const balance = balanceInfo(customer.balance);
        get('customer-profile-name').textContent = customer.shop_name;
        get('customer-profile-contact').textContent =
            [customer.address, customer.phone].filter(Boolean).join(' · ') || 'No contact details';
        get('customer-profile-status').textContent = customer.is_active ? 'Active shop' : 'Inactive shop';
        get('customer-added-by').textContent = 'Added by: ' + customer.added_by;
        get('customer-metrics').replaceChildren();

        addMetric('Current balance', balance.label, 'customer-balance ' + balance.style);
        addMetric('Grape rate', customer.default_rate == null ? 'Not set' : money(customer.default_rate));
        addMetric('Recorded sales', money(customer.total_sales));
        addMetric('Recorded payments', money(customer.total_payments));

        const form = get('customer-edit-form');
        form.elements.shop_name.value = customer.shop_name;
        form.elements.phone.value = customer.phone || '';
        form.elements.address.value = customer.address || '';
        form.elements.default_rate.value = customer.default_rate ?? '';
        form.elements.is_active.checked = customer.is_active;
        get('customer-profile-content').hidden = false;
    }

    async function refreshProfile() {
        const id = state.customerId;
        const request = ++state.profileRequest;
        const message = get('customer-profile-message');
        try {
            const customer = await Rawah.api('/api/customers/' + encodeURIComponent(id));
            if (id !== state.customerId || request !== state.profileRequest) {
                return false;
            }
            renderProfile(customer);
            await window.RawahCustomerRates.load(id);
            return id === state.customerId;
        } catch (error) {
            if (id === state.customerId && request === state.profileRequest) {
                Rawah.showMessage(message, error.message, true);
            }
            return false;
        }
    }

    async function openProfile(id) {
        state.customerId = id;
        state.historyPage = 1;
        state.historyRequest++;
        get('customer-directory').hidden = true;
        get('customer-profile').hidden = false;
        get('customer-profile-content').hidden = true;
        get('customer-edit-panel').open = false;
        get('customer-history-month').value = '';
        get('customer-history-list').replaceChildren();
        Rawah.showMessage(get('customer-profile-message'), 'Loading account...');
        window.scrollTo(0, 0);

        if (await refreshProfile()) {
            Rawah.showMessage(get('customer-profile-message'), '');
            await loadHistory();
        }
    }

    async function loadHistory() {
        const id = state.customerId;
        if (!id) {
            return;
        }
        const request = ++state.historyRequest;
        const list = get('customer-history-list');
        const message = get('customer-history-message');
        const params = new URLSearchParams({
            page: String(state.historyPage),
            month: get('customer-history-month').value
        });
        list.replaceChildren();
        get('customer-history-pages').hidden = true;
        Rawah.showMessage(message, 'Loading history...');

        try {
            const result = await Rawah.api('/api/customers/' + encodeURIComponent(id) +
                '/history?' + params.toString());
            if (request !== state.historyRequest || id !== state.customerId) {
                return;
            }
            Rawah.showMessage(message, '');
            if (!result.entries.length) {
                list.append(element('p', 'No transactions in this period.', 'muted'));
            }
            for (const entry of result.entries) {
                const card = element('article', '', 'customer-history-card');
                card.append(element('strong', entry.description));
                card.append(element('p', entry.entry_date.split('-').reverse().join('/'), 'muted'));
                if (entry.entry_type === 'delivery') {
                    const quantities = 'Sold: ' + entry.sold_qty + ' · Samples: ' +
                        entry.sample_qty + ' · Replacements: ' + entry.replacement_qty;
                    card.append(element('p', quantities));
                    card.append(element('p', 'Rate: ' + money(entry.rate), 'muted'));
                }
                if (entry.method) {
                    card.append(element('p', 'Method: ' + entry.method.toUpperCase(), 'muted'));
                }
                if (entry.reason) {
                    card.append(element('p', entry.reason, 'muted'));
                }
                card.append(element('p', 'By: ' + entry.person, 'muted'));
                const change = Number(entry.change_amount);
                card.append(element('p', 'Account change: ' + (change > 0 ? '+' : '') +
                    money(change), 'customer-history-amount'));
                const balance = balanceInfo(entry.running_balance);
                card.append(element('p', 'After entry — ' + balance.label,
                    'customer-balance ' + balance.style));
                list.append(card);
            }
            pagination('history', result.page, result.has_more);
        } catch (error) {
            if (request === state.historyRequest && id === state.customerId) {
                Rawah.showMessage(message, error.message, true);
            }
        }
    }

    async function init() {
        const create = get('customer-create-form');
        const edit = get('customer-edit-form');
        const search = get('customer-search-form');
        const date = get('shop-opening-date');
        date.value = today();
        date.max = today();
        date.min = '1900-01-01';

        create.addEventListener('submit', async event => {
            event.preventDefault();
            const button = create.querySelector('button[type=submit]');
            const message = get('customer-create-message');
            if (button.disabled) {
                return;
            }
            button.disabled = true;
            Rawah.showMessage(message, '');
            try {
                const body = formFields(create);
                body.opening_balance = create.elements.opening_balance.value;
                body.opening_date = date.value;
                const result = await Rawah.api('/api/customers', {
                    method: 'POST',
                    body: JSON.stringify(body)
                });
                create.reset();
                date.value = today();
                get('customer-create-panel').open = false;
                Rawah.showMessage(message, 'Customer saved.');
                await openProfile(result.id);
            } catch (error) {
                Rawah.showMessage(message, error.message, true);
            } finally {
                button.disabled = false;
            }
        });

        edit.addEventListener('submit', async event => {
            event.preventDefault();
            const id = state.customerId;
            const button = edit.querySelector('button[type=submit]');
            const message = get('customer-profile-message');
            if (!id || button.disabled) {
                return;
            }
            button.disabled = true;
            try {
                const body = formFields(edit);
                body.is_active = edit.elements.is_active.checked;
                await Rawah.api('/api/customers/' + encodeURIComponent(id), {
                    method: 'PATCH',
                    body: JSON.stringify(body)
                });
                if (id === state.customerId) {
                    get('customer-edit-panel').open = false;
                    if (await refreshProfile()) {
                        Rawah.showMessage(message, 'Customer updated.');
                    }
                }
            } catch (error) {
                if (id === state.customerId) {
                    Rawah.showMessage(message, error.message, true);
                }
            } finally {
                button.disabled = false;
            }
        });

        search.addEventListener('submit', event => {
            event.preventDefault();
            state.search = search.elements.search.value.trim();
            state.filter = search.elements.filter.value;
            state.listPage = 1;
            loadList();
        });
        get('customer-filter').addEventListener('change', () => {
            search.requestSubmit();
        });
        get('customer-previous').addEventListener('click', () => {
            state.listPage = Math.max(1, state.listPage - 1);
            loadList();
        });
        get('customer-next').addEventListener('click', () => {
            state.listPage++;
            loadList();
        });
        get('customer-back').addEventListener('click', () => {
            state.customerId = null;
            state.profileRequest++;
            state.historyRequest++;
            get('customer-profile').hidden = true;
            get('customer-directory').hidden = false;
            loadList();
            window.scrollTo(0, 0);
        });
        get('customer-history-month').addEventListener('change', () => {
            state.historyPage = 1;
            loadHistory();
        });
        get('customer-history-all').addEventListener('click', () => {
            get('customer-history-month').value = '';
            state.historyPage = 1;
            loadHistory();
        });
        get('history-previous').addEventListener('click', () => {
            state.historyPage = Math.max(1, state.historyPage - 1);
            loadHistory();
        });
        get('history-next').addEventListener('click', () => {
            state.historyPage++;
            loadHistory();
        });
        await loadList();
    }

    return { init };
})();