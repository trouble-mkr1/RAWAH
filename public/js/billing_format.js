// Shared display helpers for the bill list and printable bill.
window.RawahBillingFormat = (() => {
    function money(value) {
        const text = String(value);
        if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
            throw new Error('Invalid bill amount.');
        }
        const [whole, fraction = ''] = text.split('.');
        return '₹' + BigInt(whole).toLocaleString('en-IN') + '.' +
            fraction.padEnd(2, '0');
    }

    function date(value) {
        const [year, month, day] = value.split('-');
        return day + '/' + month + '/' + year;
    }

    function currentMonth() {
        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit'
        }).formatToParts(new Date());
        const get = type => parts.find(part => part.type === type).value;
        return get('year') + '-' + get('month');
    }

    function element(tag, text, className = '') {
        const item = document.createElement(tag);
        item.textContent = text;
        item.className = className;
        return item;
    }

    return { money, date, currentMonth, element };
})();
