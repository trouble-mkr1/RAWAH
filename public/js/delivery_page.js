// this will include mobile line sales and everything related to it
window.RawahDelivery = (() => {
    const state = {
        options: null,
        shop: null,
        page: 1,
        search: '',
        searchRequest: 0,
        pending: null,
        saving: false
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
        node('delivery-rate').disabled = !shop.is_active;
        node('delivery-rate').value = shop.default_rate;
        for (const key of ['sold', 'samples', 'replacements']) {
            node('delivery-' + key).value = '0';
        }
        node('delivery-paid').value = '0';
        node('delivery-cash').checked = true;
        node('delivery-upi').checked = false;
        node('delivery-date').value = state.options.today;
        node('delivery-agent').value = String(Rawah.context.user.id);
        Rawah.showMessage(node('delivery-form-message'), '');
        updatePreview();
    }

    function readValues() {
        return {
            sold: quantity(node('delivery-sold').value),
            samples: quantity(node('delivery-samples').value),
            replacements: quantity(node('delivery-replacements').value),
            rate: paise(node('delivery-rate').value),
            payment: paise(node('delivery-paid').value)
        };
    }

    function updatePreview() {
        if (!state.shop) {
            return false;
        }
        const values = readValues();
        const currentStock = BigInt(state.options.available_bottles);
        node('delivery-current-stock').textContent = currentStock.toLocaleString('en-IN');
        node('delivery-method').hidden = !(values.payment > 0n);

        const validQuantities = values.sold !== null && values.samples !== null &&
            values.replacements !== null;
        const total = validQuantities ? values.sold + values.samples + values.replacements : null;
        const validRate = total === 0n || values.rate > 0n;
        const sale = validQuantities && validRate
            ? values.sold * (values.rate ?? 0n) : null;
        const stockAfter = total === null ? null : currentStock - total;
        const balance = paise(state.shop.balance, true);
        const newBalance = sale === null || values.payment === null
            ? null : balance + sale - values.payment;

        node('delivery-total-qty').textContent = total === null ? '—' : total.toLocaleString('en-IN');
        node('delivery-stock-after').textContent = stockAfter === null
            ? '—' : stockAfter.toLocaleString('en-IN');
        node('delivery-stock-after').className = stockAfter < 0n ? 'delivery-invalid' : '';
        node('delivery-sale-amount').textContent = sale === null ? '—' : money(sale);
        node('delivery-payment-preview').textContent = values.payment === null ? '—' : money(values.payment);
        node('delivery-balance-after').textContent = newBalance === null
            ? '—' : balanceLabel(newBalance);
        node('delivery-balance-after').className = newBalance > 0n ? 'delivery-invalid' : '';

        return validQuantities && validRate && values.payment !== null &&
            (total > 0n || values.payment > 0n) &&
            (state.shop.is_active || total === 0n);
    }

    function renderReceipt(result) {
        const details = node('delivery-result-details');
        details.replaceChildren();
        const lines = [
            result.shop_name + ' · ' + result.entry_date,
            'Delivered / collected by: ' + result.agent_name,
            'Sold: ' + result.sold_qty + ' · Samples: ' + result.sample_qty +
                ' · Replacements: ' + result.replacement_qty,
            'Sale: ' + money(paise(result.sale_amount, true)),
            'Payment: ' + money(paise(result.payment_amount, true)) +
                (result.payment_method ? ' (' + result.payment_method.toUpperCase() + ')' : ''),
            'Balance after entry: ' + balanceLabel(paise(result.balance, true)),
            'Stock after entry: ' + BigInt(result.available_bottles).toLocaleString('en-IN') + ' bottles'
        ];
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
                'Enter valid quantities and a positive selling rate, or a positive payment.', true);
            return;
        }
        try {
            storePending({
                request_id: requestId(),
                customer_id: String(state.shop.id),
                agent_id: node('delivery-agent').value,
                entry_date: node('delivery-date').value,
                sold_qty: node('delivery-sold').value,
                sample_qty: node('delivery-samples').value,
                replacement_qty: node('delivery-replacements').value,
                rate: node('delivery-rate').value,
                payment_amount: node('delivery-paid').value,
                payment_method: node('delivery-upi').checked ? 'upi' : 'cash'
            });
            await sendPending();
        } catch (error) {
            Rawah.showMessage(message, error.message, true);
        }
    }

    function bindCounter(key) {
        const input = node('delivery-' + key);
        for (const [suffix, change] of [['minus', -1n], ['plus', 1n]]) {
            node(key + '-' + suffix).addEventListener('click', () => {
                const value = (quantity(input.value) ?? 0n) + change;
                input.value = String(value < 0n ? 0n : value > 2147483647n ? 2147483647n : value);
                updatePreview();
            });
        }
        input.addEventListener('input', updatePreview);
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
        for (const key of ['sold', 'samples', 'replacements']) {
            bindCounter(key);
        }
        node('delivery-rate').addEventListener('input', updatePreview);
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
