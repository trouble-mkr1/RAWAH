// this will include mobile line sales and everything related to it
window.RawahDelivery = (() => {
    const state = {
        options: null,
        shop: null,
        page: 1,
        search: '',
        searchRequest: 0,
        pending: null,
        saving: false,
        cards: []
    };

    function node(id) {
        return document.getElementById(id);
    }

    function quantity(value) {
        if (typeof value !== 'string' || !/^\d{1,10}$/.test(value)) {
            return null;
        }
        const amount = BigInt(value);
        return amount <= 2147483647n ? amount : null;
    }

    function paise(value, signed = false) {
        const text = String(value ?? '');
        const pattern = signed ? /^-?\d+(?:\.\d{1,2})?$/ : /^\d{1,10}(?:\.\d{1,2})?$/;
        if (!pattern.test(text)) {
            return null;
        }
        const negative = text.startsWith('-');
        const [whole, fraction = ''] = (negative ? text.slice(1) : text).split('.');
        const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
        return negative ? -amount : amount;
    }

    function money(amount) {
        const negative = amount < 0n;
        const absolute = negative ? -amount : amount;
        const whole = (absolute / 100n).toLocaleString('en-IN');
        const fraction = String(absolute % 100n).padStart(2, '0');
        return (negative ? '−' : '') + '₹' + whole + '.' + fraction;
    }

    function balanceLabel(amount) {
        if (amount > 0n) {
            return 'Pending: ' + money(amount);
        }
        if (amount < 0n) {
            return 'Advance: ' + money(-amount);
        }
        return 'Settled: ' + money(0n);
    }

    function element(tag, text, className = '') {
        const item = document.createElement(tag);
        item.textContent = text;
        item.className = className;
        return item;
    }

    // getRandomValues works on the local HTTP Wi-Fi test URL as well as HTTPS.
    function requestId() {
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        bytes[6] = (bytes[6] & 15) | 64;
        bytes[8] = (bytes[8] & 63) | 128;
        const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
        return [
            hex.slice(0, 8),
            hex.slice(8, 12),
            hex.slice(12, 16),
            hex.slice(16, 20),
            hex.slice(20)
        ].join('-');
    }

    function pendingKey() {
        return 'rawah-pending-delivery-' + Rawah.context.user.id;
    }

    function storePending(body) {
        state.pending = body;
        try {
            if (body) {
                sessionStorage.setItem(pendingKey(), JSON.stringify(body));
            } else {
                sessionStorage.removeItem(pendingKey());
            }
        } catch (error) {
            // In-memory retry still works if the browser disables storage.
        }
    }

    function restorePending() {
        try {
            const saved = sessionStorage.getItem(pendingKey());
            if (saved) {
                const body = JSON.parse(saved);
                if (body && typeof body.request_id === 'string') {
                    state.pending = body;
                }
            }
        } catch (error) {
            // Nothing to restore; no business data has been submitted here.
        }
    }

    async function loadOptions() {
        state.options = await Rawah.api('/api/delivery/options');
        const select = node('delivery-agent');
        select.replaceChildren();

        for (const agent of state.options.agents) {
            const option = element('option', agent.full_name);
            option.value = String(agent.id);
            select.append(option);
        }
        select.value = String(Rawah.context.user.id);
        select.disabled = !state.options.can_assign;
        node('delivery-agent-note').textContent = state.options.can_assign
            ? 'Defaults to your account. Select another agent for their recorded work.'
            : 'Automatically linked to your account.';
        node('delivery-date').max = state.options.today;
        node('delivery-date').value = state.options.today;
    }

    async function loadShops(page = 1) {
        const request = ++state.searchRequest;
        const list = node('delivery-shop-list');
        const message = node('delivery-shop-message');
        const query = new URLSearchParams({
            search: state.search,
            page: String(page)
        });

        list.replaceChildren();
        node('delivery-shop-pages').hidden = true;
        Rawah.showMessage(message, 'Loading shops...');

        try {
            const data = await Rawah.api('/api/delivery/shops?' + query.toString());
            if (request !== state.searchRequest) {
                return;
            }
            state.page = data.page;
            Rawah.showMessage(message, '');

            if (!data.shops.length) {
                list.append(element('p', 'No shops found.', 'muted'));
            }
            for (const shop of data.shops) {
                const balance = paise(shop.balance, true);
                const style = balance > 0n ? 'pending' : balance < 0n ? 'credit' : 'settled';
                const card = element('button', '', 'customer-card ' + style);
                card.type = 'button';
                card.append(element('strong', shop.shop_name));
                card.append(element('span', shop.address || 'No address', 'muted'));
                card.append(element('span', balanceLabel(balance), 'customer-balance ' + style));
                if (!shop.is_active) {
                    card.append(element('span', 'Inactive · payment only', 'muted'));
                }
                card.addEventListener('click', () => selectShop(shop));
                list.append(card);
            }

            node('delivery-shop-pages').hidden = data.page === 1 && !data.has_more;
            node('delivery-page-number').textContent = 'Page ' + data.page;
            node('delivery-previous').disabled = data.page === 1;
            node('delivery-next').disabled = !data.has_more;
        } catch (error) {
            if (request === state.searchRequest) {
                Rawah.showMessage(message, error.message, true);
            }
        }
    }

    function selectShop(shop) {
        state.shop = shop;
        state.searchRequest++;
        node('delivery-shop-directory').hidden = true;
        node('delivery-result').hidden = true;
        node('delivery-entry').hidden = false;
        node('delivery-shop-name').textContent = shop.shop_name;
        node('delivery-shop-contact').textContent =
            [shop.address, shop.phone].filter(Boolean).join(' · ') || 'No contact details';
        node('delivery-shop-status').textContent = shop.is_active
            ? 'Active shop' : 'Inactive shop — payment only';
        node('delivery-current-balance').textContent =
            'Current account · ' + balanceLabel(paise(shop.balance, true));
        node('delivery-quantity-area').hidden = !shop.is_active;
        state.cards = [];
        node('delivery-product-cards').replaceChildren();
        node('delivery-add-product').disabled = false;
        node('delivery-paid').value = '0';
        node('delivery-cash').checked = true;
        node('delivery-upi').checked = false;
        node('delivery-date').value = state.options.today;
        node('delivery-agent').value = String(Rawah.context.user.id);
        Rawah.showMessage(node('delivery-form-message'), '');
        updatePreview();
    }

    function productLabel(product) {
        return product.name + ' · ' + product.bottle_ml + ' ml';
    }

    function refreshSelectors() {
        for (const card of state.cards) {
            const selected = card.select.value;
            card.select.replaceChildren();
            const placeholder = element('option', 'Select juice');
            placeholder.value = '';
            card.select.append(placeholder);
            for (const product of state.options.products) {
                const id = String(product.product_id);
                if (state.cards.some(other => other !== card && other.select.value === id)) {
                    continue;
                }
                const option = element('option', productLabel(product));
                option.value = id;
                card.select.append(option);
            }
            card.select.value = selected;
        }
        node('delivery-add-product').disabled = state.cards.length >=
            Math.min(50, state.options.products.length);
    }

    function makeInput(type, min, max, step, value) {
        const input = document.createElement('input');
        input.type = 'number';
        input.inputMode = type;
        input.min = min;
        input.max = max;
        input.step = step;
        input.value = value;
        input.addEventListener('input', updatePreview);
        return input;
    }

    function addProduct() {
        if (!state.shop?.is_active || state.cards.length >=
            Math.min(50, state.options.products.length)) {
            return;
        }
        const panel = element('section', '', 'panel delivery-product-card');
        const heading = element('div', '', 'delivery-product-heading');
        const remove = element('button', 'Remove', 'delivery-remove');
        remove.type = 'button';
        heading.append(element('h2', 'Product'), remove);
        const select = document.createElement('select');
        select.setAttribute('aria-label', 'Select juice');
        const rate = makeInput('decimal', '0.01', '9999999999.99', '0.01', '');
        rate.setAttribute('aria-label', 'Selling rate per bottle in rupees');
        const card = { panel, select, rate, inputs: {} };
        panel.append(heading, select, element('p', 'Selling rate per bottle (₹)',
            'delivery-field-label'), rate);
        for (const [key, label] of [
            ['sold_qty', 'Bottles sold'],
            ['sample_qty', 'Free samples (₹0)'],
            ['replacement_qty', 'Replacements (₹0)']
        ]) {
            const row = element('div', '', 'delivery-counter-row');
            const counter = element('div', '', 'delivery-counter');
            const input = makeInput('numeric', '0', '2147483647', '1', '0');
            input.setAttribute('aria-label', label);
            card.inputs[key] = input;
            const minus = element('button', '−', 'secondary');
            const plus = element('button', '+', 'secondary');
            for (const [button, change] of [[minus, -1n], [plus, 1n]]) {
                button.type = 'button';
                button.setAttribute('aria-label', (change < 0n ? 'Decrease ' : 'Increase ') + label);
                button.addEventListener('click', () => {
                    const value = (quantity(input.value) ?? 0n) + change;
                    input.value = String(value < 0n ? 0n : value > 2147483647n ? 2147483647n : value);
                    updatePreview();
                });
            }
            counter.append(minus, input, plus);
            row.append(element('span', label, 'delivery-field-label'), counter);
            panel.append(row);
        }
        card.note = element('p', '', 'muted');
        panel.append(card.note);
        select.addEventListener('change', () => {
            rate.value = state.shop.rates?.[select.value] ?? '';
            refreshSelectors();
            updatePreview();
        });
        remove.addEventListener('click', () => {
            state.cards = state.cards.filter(item => item !== card);
            panel.remove();
            refreshSelectors();
            updatePreview();
        });
        state.cards.push(card);
        node('delivery-product-cards').append(panel);
        refreshSelectors();
        updatePreview();
    }

    function readValues() {
        const items = [];
        let valid = true;
        let total = 0n;
        let sale = 0n;
        const used = new Set();
        for (const card of state.cards) {
            const id = card.select.value;
            const product = state.options.products.find(item => String(item.product_id) === id);
            const sold = quantity(card.inputs.sold_qty.value);
            const samples = quantity(card.inputs.sample_qty.value);
            const replacements = quantity(card.inputs.replacement_qty.value);
            const rate = paise(card.rate.value);
            if (!product || used.has(id) || sold === null || samples === null || replacements === null) {
                valid = false;
                card.note.textContent = 'Select a juice and enter valid quantities.';
                continue;
            }
            used.add(id);
            const count = sold + samples + replacements;
            const after = BigInt(product.available_bottles) - count;
            if (count > 0n && (rate === null || rate <= 0n || sold * rate > 9999999999999999n)) {
                valid = false;
            }
            if (after < 0n) {
                valid = false;
            }
            card.note.textContent = 'Available: ' + product.available_bottles +
                ' · After entry: ' + after + ' bottles';
            card.note.className = after < 0n ? 'delivery-invalid' : 'muted';
            total += count;
            sale += sold * (rate ?? 0n);
            if (count > 0n) {
                items.push({
                    product_id: id,
                    sold_qty: String(sold),
                    sample_qty: String(samples),
                    replacement_qty: String(replacements),
                    rate: card.rate.value
                });
            }
        }
        return { items, total, sale, valid, payment: paise(node('delivery-paid').value) };
    }

    function updatePreview() {
        if (!state.shop) {
            return false;
        }
        const values = readValues();
        node('delivery-method').hidden = !(values.payment > 0n);
        node('delivery-total-qty').textContent = values.total.toLocaleString('en-IN');
        const summary = node('delivery-product-summary');
        summary.replaceChildren();
        for (const item of values.items) {
            const product = state.options.products.find(p => String(p.product_id) === item.product_id);
            const count = BigInt(item.sold_qty) + BigInt(item.sample_qty) + BigInt(item.replacement_qty);
            const row = element('div', '', 'delivery-product-summary-row');
            row.append(element('span', productLabel(product)),
                element('strong', product.available_bottles + ' stock · ' + count + ' out · ' +
                    (BigInt(product.available_bottles) - count) + ' left'));
            summary.append(row);
        }
        node('delivery-sale-amount').textContent = values.valid ? money(values.sale) : '—';
        node('delivery-payment-preview').textContent = values.payment === null ? '—' : money(values.payment);
        const balance = paise(state.shop.balance, true);
        const next = !values.valid || values.payment === null ? null : balance + values.sale - values.payment;
        node('delivery-balance-after').textContent = next === null ? '—' : balanceLabel(next);
        node('delivery-balance-after').className = next > 0n ? 'delivery-invalid' : '';
        return values.valid && values.payment !== null &&
            (values.total > 0n || values.payment > 0n) && (state.shop.is_active || values.total === 0n);
    }

    function renderReceipt(result) {
        const details = node('delivery-result-details');
        details.replaceChildren();
        const lines = [
            result.shop_name + ' · ' + result.entry_date,
            'Delivered / collected by: ' + result.agent_name
        ];
        for (const item of result.items) {
            lines.push(item.name + ' · ' + item.bottle_ml + ' ml: Sold ' + item.sold_qty +
                ' · Samples ' + item.sample_qty + ' · Replacements ' + item.replacement_qty);
        }
        lines.push('Sale: ' + money(paise(result.sale_amount, true)),
            'Payment: ' + money(paise(result.payment_amount, true)) +
                (result.payment_method ? ' (' + result.payment_method.toUpperCase() + ')' : ''),
            'Balance after entry: ' + balanceLabel(paise(result.balance, true)));
        if (result.delivery_id) {
            lines.push('Delivery #' + result.delivery_id);
        }
        if (result.payment_id) {
            lines.push('Payment #' + result.payment_id);
        }
        if (result.replayed) {
            lines.push('Previously saved entry confirmed. No duplicate was created.');
        }
        for (const line of lines) {
            details.append(element('p', line));
        }
        if (result.delivery_id) {
            const link = element('a', 'View / print bill', 'primary link-button');
            link.href = '/bill/' + encodeURIComponent(result.delivery_id);
            details.append(link);
        } else {
            details.append(element('p', 'Payment-only entry. No goods bill created.', 'muted'));
        }
        node('delivery-result').hidden = false;
    }

    function showPending() {
        node('delivery-entry').hidden = true;
        node('delivery-shop-directory').hidden = true;
        node('delivery-pending-panel').hidden = false;
    }

    async function sendPending() {
        if (!state.pending || state.saving) {
            return;
        }
        state.saving = true;
        const button = node('delivery-retry');
        const message = node('delivery-pending-message');
        button.disabled = true;
        showPending();
        Rawah.showMessage(message, 'Saving entry...');

        let result;
        try {
            result = await Rawah.api('/api/delivery', {
                method: 'POST',
                body: JSON.stringify(state.pending)
            });
        } catch (error) {
            // These responses mean the request was rejected without a commit.
            // For network/server/session failures, retain the exact request ID.
            if ([400, 404, 409].includes(error.status)) {
                storePending(null);
                node('delivery-pending-panel').hidden = true;
                if (state.shop) {
                    node('delivery-entry').hidden = false;
                    Rawah.showMessage(node('delivery-form-message'), error.message, true);
                } else {
                    node('delivery-shop-directory').hidden = false;
                    Rawah.showMessage(node('delivery-message'), error.message, true);
                    await loadShops();
                }
            } else {
                Rawah.showMessage(message, error.message +
                    ' Save not confirmed. Retry this same entry; do not enter it again.', true);
            }
            state.saving = false;
            button.disabled = false;
            return;
        }

        // A refresh failure after a confirmed save is NOT a failed delivery.
        storePending(null);
        state.shop = null;
        node('delivery-pending-panel').hidden = true;
        Rawah.showMessage(node('delivery-message'), '');
        try {
            renderReceipt(result);
            await loadOptions();
            node('delivery-shop-directory').hidden = false;
            await loadShops(state.page);
        } catch (error) {
            Rawah.showMessage(node('delivery-message'),
                'Entry saved. Refresh this page before starting another delivery.', true);
        } finally {
            state.saving = false;
            button.disabled = false;
        }
    }

    async function submit(event) {
        event.preventDefault();
        if (state.saving || state.pending) {
            return;
        }
        const message = node('delivery-form-message');
        if (!updatePreview()) {
            Rawah.showMessage(message,
                'Check juice, selling rate, quantities and stock, or remove product cards for a payment-only visit.', true);
            return;
        }
        try {
            storePending({
                request_id: requestId(),
                customer_id: String(state.shop.id),
                agent_id: node('delivery-agent').value,
                entry_date: node('delivery-date').value,
                items: readValues().items,
                payment_amount: node('delivery-paid').value,
                payment_method: node('delivery-upi').checked ? 'upi' : 'cash'
            });
            await sendPending();
        } catch (error) {
            Rawah.showMessage(message, error.message, true);
        }
    }

    async function init() {
        await loadOptions();
        node('delivery-search-form').addEventListener('submit', event => {
            event.preventDefault();
            state.search = node('delivery-search').value;
            return loadShops();
        });
        node('delivery-previous').addEventListener('click', () => loadShops(Math.max(1, state.page - 1)));
        node('delivery-next').addEventListener('click', () => loadShops(state.page + 1));
        node('delivery-change-shop').addEventListener('click', () => {
            state.shop = null;
            node('delivery-entry').hidden = true;
            node('delivery-shop-directory').hidden = false;
            return loadShops(state.page);
        });
        node('delivery-add-product').addEventListener('click', addProduct);
        node('delivery-paid').addEventListener('input', updatePreview);
        node('delivery-form').addEventListener('submit', submit);
        node('delivery-retry').addEventListener('click', sendPending);

        restorePending();
        if (state.pending) {
            showPending();
        } else {
            await loadShops();
        }
    }

    return { init };
})();
