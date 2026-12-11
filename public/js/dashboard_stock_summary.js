// Dashboard is read-only; the stock page handles edits.
window.RawahDashboardStock = (() => {
    function node(id) {
        return document.getElementById(id);
    }

    function quantity(value) {
        return BigInt(value ?? 0).toLocaleString('en-IN');
    }

    function text(tag, value, className = '') {
        const element = document.createElement(tag);
        element.textContent = value;
        element.className = className;
        return element;
    }

    async function init() {
        node('dashboard-stock-link').hidden = !Rawah.has('stock');
        const summary = await Rawah.api('/api/stock/dashboard-summary');
        node('dashboard-stock-month').textContent = 'This month: ' + summary.month;
        const list = node('dashboard-product-stocks');
        list.replaceChildren();
        for (const product of summary.products) {
            const card = text('article', '', 'dashboard-product-card');
            card.append(text('h3', product.name + ' · ' + product.bottle_ml + ' ml'));
            card.append(text('p', quantity(product.available_bottles) + ' bottles', 'stock-available'));
            const metrics = text('div', '', 'stock-metrics');
            for (const [key, label] of [
                ['produced', 'Produced'], ['rejected', 'Rejected'], ['sold', 'Sold'],
                ['samples', 'Free samples'], ['replacements', 'Replacements'], ['damaged', 'Damaged']
            ]) {
                const metric = text('div', '');
                metric.append(text('span', label), text('strong', quantity(product[key])));
                metrics.append(metric);
            }
            card.append(metrics);
            list.append(card);
        }
    }

    return { init };
})();
