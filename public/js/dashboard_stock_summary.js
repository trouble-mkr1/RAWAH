// only the dashboard summary. no editings

window.RawahDashboardStock = (() => {
    function node(id) {
        return document.getElementById(id);
    }

    function quantity(value) {
        return BigInt(value ?? 0).toLocaleString('en-IN');
    }

    async function init() {
        node('dashboard-stock-link').hidden = !Rawah.has('stock');
        const summary = await Rawah.api('/api/stock/dashboard-summary');
        node('dashboard-stock-available').textContent = 
            quantity(summary.available_bottles) + ' bottles';
        node('dashboard-stock-month').textContent = 
            'This month: ' + summary.month;

        const fields = [
            'produced',
            'rejected',
            'sold',
            'samples',
            'replacements',
            'damaged'
        ];

        for (const field of fields) {
            node('dashboard-stock-' + field).textContent = 
                quantity(summary[field]);
        }
    }

    return { init };
})();
