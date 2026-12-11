window.RawahCustomerRates = (() => {
    let generation = 0;

    async function load(customerId) {
        const current = ++generation;
        const list = document.getElementById('customer-product-rates');
        const message = document.getElementById('customer-rates-message');
        list.replaceChildren();
        Rawah.showMessage(message, 'Loading rates...');
        try {
            const data = await Rawah.api('/api/customer-rates/' + encodeURIComponent(customerId));
            if (current !== generation) {
                return;
            }
            for (const product of data.products) {
                if (product.legacy_grape) {
                    continue; // Grape rate is edited in the existing shop form.
                }
                const form = document.createElement('form');
                const label = document.createElement('label');
                label.textContent = product.name + ' · ' + product.bottle_ml + ' ml (₹)';
                const input = document.createElement('input');
                input.id = 'customer-rate-' + product.id;
                label.htmlFor = input.id;
                input.type = 'number';
                input.inputMode = 'decimal';
                input.min = '0.01';
                input.max = '9999999999.99';
                input.step = '0.01';
                input.required = true;
                input.value = product.rate ?? '';
                input.placeholder = 'Not set';
                const button = document.createElement('button');
                button.type = 'submit';
                button.className = 'secondary customer-spaced';
                button.textContent = 'Save rate';
                form.append(label, input, button);
                form.addEventListener('submit', async event => {
                    event.preventDefault();
                    button.disabled = true;
                    try {
                        await Rawah.api('/api/customer-rates/' + customerId + '/' + product.id, {
                            method: 'PUT',
                            body: JSON.stringify({ rate: input.value })
                        });
                        if (current === generation) {
                            Rawah.showMessage(message, 'Rate saved.');
                        }
                    } catch (error) {
                        if (current === generation) {
                            Rawah.showMessage(message, error.message, true);
                        }
                    } finally {
                        button.disabled = false;
                    }
                });
                list.append(form);
            }
            Rawah.showMessage(message, list.children.length ? '' : 'No additional products yet.');
        } catch (error) {
            if (current === generation) {
                Rawah.showMessage(message, error.message, true);
            }
        }
    }

    return { load };
})();
