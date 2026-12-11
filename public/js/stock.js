// production and stocks will no more stay inside the dashboard.
// seperate page now
window.RawahStock = (() => {
    let page = 1;
    let requestNumber = 0;
    let today = '';
    let initialized = false;
    let productId = '';
    let loadingProduct = false;
    let summaryReady = false;
    let saving = false;

    function node(id) {
        return document.getElementById(id);
    }

    function formatQty(value) {
        return BigInt(value ?? 0).toLocaleString('en-IN');
    }

    function setDates() {
        for (const id of ['production-date', 'adjustment-date']) {
            node(id).value = today;
            node(id).max = today;
        }
    }

    function previewProduction() {
        const produced = Number(node('produced-qty').value);
        const rejected = Number(node('rejected-qty').value);
        const valid = Number.isInteger(produced) && produced >= 0 &&
            Number.isInteger(rejected) && rejected >= 0 && rejected <= produced;
        const preview = node('production-preview');
        preview.className = 'stock-preview' + (valid ? '' : ' invalid');
        preview.textContent = valid
            ? 'Saleable bottles: ' + formatQty(produced - rejected)
            : 'Enter valid quantities. Rejects cannot exceed production';
    }

    function updateAdjustmentKind() {
        const kind = node('adjustment-kind').value;
        const direction = node('adjustment-direction');
        direction.disabled = kind !== 'correction';

        if (kind === 'opening') {
            direction.value = 'add';
            node('adjustment-hint').textContent = 
                'Record existing saleable bottles once, at the start of your stock ledger';
        } else if (kind === 'damage') {
            direction.value = 'remove';
            node('adjustment-hint').textContent = 
                'remove spoiled or damaged bottles already counted in stock';
        } else {
            node('adjustment-hint').textContent = 
                'Use a correction if the physical count differs from the website';
        }
    }

    async function loadSummary() {
        const summary = await Rawah.api('/api/stock/summary?product_id=' + encodeURIComponent(productId));
        today = summary.today;
        summaryReady = true;
        node('stock-available').textContent = formatQty(summary.available_bottles) + ' bottles';
        node('stock-month-label').textContent = 'This month: ' + summary.month;
        node('stock-produced').textContent = formatQty(summary.produced);
        node('stock-rejected').textContent = formatQty(summary.rejected);
        node('stock-saleable').textContent = formatQty(
            BigInt(summary.produced) - BigInt(summary.rejected)
        );
        node('stock-sold').textContent = formatQty(summary.sold);
        node('stock-samples').textContent = formatQty(summary.samples);
        node('stock-replacements').textContent = formatQty(summary.replacements);
        node('stock-damaged').textContent = formatQty(summary.damaged);
        node('stock-opening-option').disabled = summary.has_opening;
        node('stock-opening-note').textContent = summary.has_opening
            ? 'Opening stock recorded. Use corrections for later count differences'
            : 'If you already have bottles in stock, record the opening quantity once. ' +
                'Start from zero if none are available';
        
        if (summary.has_opening && node('adjustment-kind').value === 'opening') {
            node('adjustment-kind').value = 'correction';
            updateAdjustmentKind();
        }
        node('production-date').max = today;
        node('adjustment-date').max = today;
    }

    function appendText(card, text, className = '') {
        const paragraph = document.createElement('p');
        paragraph.textContent = text;
        paragraph.className = className;
        card.append(paragraph);
    }

    function renderEntry(entry) {
        const card = document.createElement('article');
        card.className = 'stock-history-card';
        const labels = {
            opening: 'Opening stock',
            damage: 'Damage / spoilage',
            correction: 'Stock correction'
        };
        let title = 'Delivery';
        if (entry.entry_type === 'production') {
            title = 'Production';
        } else if (entry.entry_type === 'adjustment') {
            title = labels[entry.kind] || 'Adjustment';
        }
        appendText(card, entry.entry_date + ' · ' + title);

        const change = BigInt(entry.quantity_change);
        const sign = change > 0n ? '+' : '';
        const style = 'stock-change' + (change < 0n ? ' removal' : '');
        appendText(card, sign + formatQty(change) + ' bottles', style);

        if (entry.entry_type === 'production') {
            appendText(card, 'Produced: ' + formatQty(entry.produced_qty) +
                ' · Rejected: ' + formatQty(entry.rejected_qty));
        } else if (entry.entry_type === 'delivery') {
            appendText(card, 'Sold: ' + formatQty(entry.sold_qty) +
                ' · Samples: ' + formatQty(entry.sample_qty) +
                ' · Replacements: ' + formatQty(entry.replacement_qty));
        }
        if (entry.remarks || entry.reason) {
            appendText(card, entry.remarks || entry.reason);
        }
        appendText(card, 'Recorded by: ' + entry.recorded_by_name, 'muted');
        appendText(card, 'Balance: ' + formatQty(entry.running_stock) + ' bottles');
        return card;
    }

    async function loadHistory(targetPage = 1) {
        const request = ++requestNumber;
        const query = new URLSearchParams({
            product_id: productId,
            month: node('stock-history-month').value,
            page: String(targetPage)
        });
        const message = node('stock-history-message');
        Rawah.showMessage(message, 'Loading stock history...');

        try {
            const data = await Rawah.api('/api/stock/history?' + query.toString());
            if (request !== requestNumber) {
                return;
            }
            page = data.page;
            const list = node('stock-history-list');
            list.replaceChildren();
            for (const entry of data.entries) {
                list.append(renderEntry(entry));
            }
            node('stock-page-number').textContent = 'Page ' + page;
            node('stock-previous').disabled = page === 1;
            node('stock-next').disabled = !data.has_more;
            node('stock-history-pages').hidden = page === 1 && !data.has_more;
            Rawah.showMessage(message, data.entries.length ? '' : 'No stock records for this period.');
        } catch (error) {
            if (request === requestNumber) {
                Rawah.showMessage(message, error.message, true);
            }
        }
    }

    async function saveEntry(event, endpoint, body, messageId, reset) {
        event.preventDefault();
        const button = event.currentTarget.querySelector('button[type=submit]');
        if (button.disabled || saving || loadingProduct || !summaryReady) {
            return;
        }
        button.disabled = true;
        saving = true;
        node('stock-product').disabled = true;
        body.product_id = productId;
        const message = node(messageId);
        Rawah.showMessage(message, '');

        try {
            await Rawah.api(endpoint, {
                method: 'POST',
                body: JSON.stringify(body)
            });
        } catch (error) {
            Rawah.showMessage(message, error.message, true);
            button.disabled = false;
            saving = false;
            node('stock-product').disabled = false;
            return;
        }

        // A failed refresh must not be presented as a failed save.
        reset();
        Rawah.showMessage(message, 'Saved successfully.');
        try {
            await loadSummary();
            await loadHistory();
            Rawah.showMessage(node('stock-message'), '');
        } catch (error) {
            Rawah.showMessage(node('stock-message'),
                'Record saved. Refresh the page to update the stock summary.', true);
        } finally {
            button.disabled = false;
            saving = false;
            node('stock-product').disabled = false;
        }
    }

    async function init() {
        if (initialized) {
            return;
        }
        const result = await Rawah.api('/api/stock/products');
        const selector = node('stock-product');
        selector.replaceChildren();
        for (const product of result.products) {
            const option = document.createElement('option');
            option.value = String(product.product_id);
            option.textContent = product.name + ' · ' + product.bottle_ml + ' ml';
            selector.append(option);
        }
        if (!result.products.length) {
            throw new Error('Create a product first.');
        }
        productId = String(result.products[0].product_id);
        selector.value = productId;
        await loadSummary();
        selector.addEventListener('change', async () => {
            loadingProduct = true;
            summaryReady = false;
            selector.disabled = true;
            productId = selector.value;
            requestNumber++;
            node('stock-history-list').replaceChildren();
            node('stock-available').textContent = 'Loading...';
            node('stock-production-form').reset();
            node('stock-adjustment-form').reset();
            try {
                await loadSummary();
                setDates();
                updateAdjustmentKind();
                previewProduction();
                await loadHistory();
                Rawah.showMessage(node('stock-message'), '');
            } catch (error) {
                Rawah.showMessage(node('stock-message'), error.message, true);
            } finally {
                loadingProduct = false;
                selector.disabled = false;
            }
        });
        setDates();
        node('stock-history-month').value = today.slice(0, 7);
        updateAdjustmentKind();
        previewProduction();

        node('produced-qty').addEventListener('input', previewProduction);
        node('rejected-qty').addEventListener('input', previewProduction);
        node('adjustment-kind').addEventListener('change', updateAdjustmentKind);

        node('stock-production-form').addEventListener('submit', event => {
            const body = {
                production_date: node('production-date').value,
                produced_qty: node('produced-qty').value,
                rejected_qty: node('rejected-qty').value,
                remarks: node('production-remarks').value
            };
            return saveEntry(event, '/api/stock/production', body, 'production-message', () => {
                node('stock-production-form').reset();
                node('production-date').value = today;
                previewProduction();
            });
        });

        node('stock-adjustment-form').addEventListener('submit', event => {
            const body = {
                adjustment_date: node('adjustment-date').value,
                kind: node('adjustment-kind').value,
                direction: node('adjustment-direction').value,
                quantity: node('adjustment-qty').value,
                reason: node('adjustment-reason').value
            };
            return saveEntry(event, '/api/stock/adjustments', body, 'adjustment-message', () => {
                node('stock-adjustment-form').reset();
                node('adjustment-date').value = today;
                updateAdjustmentKind();
            });
        });

        node('stock-history-form').addEventListener('submit', event => {
            event.preventDefault();
            return loadHistory();
        });
        node('stock-all-dates').addEventListener('click', () => {
            node('stock-history-month').value = '';
            return loadHistory();
        });
        node('stock-previous').addEventListener('click', () => loadHistory(Math.max(1, page - 1)));
        node('stock-next').addEventListener('click', () => loadHistory(page + 1));
        initialized = true;
        await loadHistory();
    }

    return { init };
})();
