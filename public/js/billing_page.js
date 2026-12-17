window.RawahBilling = (() => {
    const state = { page: 1, request: 0, search: '', month: '' };
    const node = id => document.getElementById(id);

    function renderBill(bill) {
        const format = window.RawahBillingFormat;
        const card = format.element('article', '', 'bill-list-card');
        card.append(
            format.element('h3', bill.shop_name_snapshot),
            format.element('p', bill.bill_number + ' · ' +
                format.date(bill.delivery_date), 'muted')
        );
        if (bill.address_snapshot) {
            card.append(format.element('p', bill.address_snapshot, 'muted'));
        }
        card.append(
            format.element('p', 'Delivered by: ' + bill.delivered_by_snapshot, 'muted'),
            format.element('p', bill.total_bottles + ' bottles · ' +
                bill.product_count + ' product(s)'),
            format.element('p', format.money(bill.sale_amount), 'bill-list-amount')
        );
        const link = format.element('a', 'View / print bill', 'secondary link-button');
        link.href = '/bill/' + encodeURIComponent(bill.id);
        card.append(link);
        return card;
    }

    async function load() {
        const request = ++state.request;
        const message = node('billing-message');
        const list = node('billing-list');
        list.replaceChildren();
        node('billing-prev').disabled = true;
        node('billing-next').disabled = true;
        Rawah.showMessage(message, 'Loading bills...');
        const params = new URLSearchParams({
            month: state.month,
            search: state.search,
            page: String(state.page)
        });
        try {
            const data = await Rawah.api('/api/billing?' + params.toString());
            if (request !== state.request) {
                return;
            }
            for (const bill of data.bills) {
                list.append(renderBill(bill));
            }
            Rawah.showMessage(message, data.bills.length ? '' :
                'No delivery bills match your search.');
            node('billing-page-number').textContent = 'Page ' + data.page;
            node('billing-prev').disabled = data.page <= 1;
            node('billing-next').disabled = !data.has_more;
        } catch (error) {
            if (request === state.request) {
                Rawah.showMessage(message, error.message, true);
                node('billing-prev').disabled = state.page <= 1;
            }
        }
    }

    async function init() {
        state.month = window.RawahBillingFormat.currentMonth();
        node('billing-month').value = state.month;
        node('billing-search-form').addEventListener('submit', event => {
            event.preventDefault();
            state.search = node('billing-search').value.trim();
            state.month = node('billing-month').value;
            state.page = 1;
            load();
        });
        node('billing-all-months').addEventListener('click', () => {
            node('billing-month').value = '';
            state.month = '';
            state.search = node('billing-search').value.trim();
            state.page = 1;
            load();
        });
        node('billing-prev').addEventListener('click', () => {
            if (state.page > 1) {
                state.page -= 1;
                load();
            }
        });
        node('billing-next').addEventListener('click', () => {
            state.page += 1;
            load();
        });
        await load();
    }

    return { init };
})();
