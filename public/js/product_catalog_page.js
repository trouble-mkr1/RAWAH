// Product catalogue and material setup. Expense forms are supplied by Phase 6.
window.RawahProductCatalog = (() => {
    const endpoint = '/api/product-catalog';

    function node(id) {
        return document.getElementById(id);
    }

    function element(tag, text = '', className = '') {
        const item = document.createElement(tag);
        item.textContent = text;
        if (className) {
            item.className = className;
        }
        return item;
    }

    function message(text, error = false) {
        Rawah.showMessage(node('product-catalog-message'), text, error);
    }

    function textInput(name, label, value = '') {
        const wrapper = element('label');
        wrapper.textContent = label;

        const input = document.createElement('input');
        input.name = name;
        input.type = 'text';
        input.maxLength = 100;
        input.required = true;
        input.value = value;
        wrapper.append(input);

        return { wrapper, input };
    }

    function submitButton(text) {
        const button = element('button', text, 'secondary');
        button.type = 'submit';
        return button;
    }

    function wireSave(form, button, status, work) {
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (button.disabled) {
                return;
            }

            button.disabled = true;
            Rawah.showMessage(status, '');

            try {
                await work();
            } catch (error) {
                Rawah.showMessage(status, error.message, true);
            } finally {
                button.disabled = false;
            }
        });
    }

    function renderMaterial(product, material) {
        const row = element('div', '', 'catalog-material');
        row.append(element('div', material.name, 'catalog-material-name'));

        if (material.is_extra) {
            row.append(element(
                'span',
                'Built-in miscellaneous expense category',
                'catalog-material-status'
            ));
            return row;
        }

        row.append(element(
            'span',
            material.is_active ? 'Active' : 'Inactive',
            'catalog-material-status'
        ));

        const details = document.createElement('details');
        details.append(element('summary', 'Edit material', 'catalog-summary'));

        const form = element('form', '', 'catalog-material-form');
        const name = textInput('name', 'Material name', material.name);

        const checkLabel = element('label', '', 'check');
        const active = document.createElement('input');
        active.type = 'checkbox';
        active.checked = material.is_active;
        checkLabel.append(active, document.createTextNode('Active material'));

        const button = submitButton('Save material');
        const status = element('p', '', 'message');
        status.hidden = true;
        status.setAttribute('role', 'status');

        form.append(name.wrapper, checkLabel, button, status);

        wireSave(form, button, status, async () => {
            await Rawah.api(
                endpoint + '/' + product.id + '/materials/' + material.id,
                {
                    method: 'PATCH',
                    body: JSON.stringify({
                        name: name.input.value,
                        is_active: active.checked
                    })
                }
            );

            await loadProducts(product.id);
            message('Material updated.');
        });

        details.append(form);
        row.append(details);
        return row;
    }

    function editProductDetails(product) {
        const details = document.createElement('details');
        details.append(element('summary', 'Edit product details', 'catalog-summary'));
        const form = element('form', '', 'catalog-material-form');
        const name = textInput('name', 'Product name', product.name);
        const size = textInput('bottle_ml', 'Bottle size (ml)', String(product.bottle_ml));
        size.input.type = 'number';
        size.input.inputMode = 'numeric';
        size.input.min = '1';
        size.input.max = '10000';
        size.input.step = '1';
        const button = submitButton('Save product details');
        const status = element('p', '', 'message');
        status.hidden = true;
        status.setAttribute('role', 'status');
        form.append(name.wrapper, size.wrapper, element('p',
            'Correct catalogue details here. Past bills stay unchanged. ' +
            'For a genuinely different bottle size with separate stock, create a new product.',
            'muted'), button, status);

        wireSave(form, button, status, async () => {
            await Rawah.api(endpoint + '/' + product.id, {
                method: 'PATCH',
                body: JSON.stringify({
                    name: name.input.value,
                    bottle_ml: size.input.value
                })
            });
            await loadProducts();
            message('Product details updated.');
        });
        details.append(form);
        return details;
    }

    function renderProduct(product, openProduct) {
        const card = element('article', '', 'panel');
        card.append(element('h2', product.name));
        card.append(element(
            'p',
            String(product.bottle_ml) + ' ml' +
                (product.legacy_grape ? ' · Existing product' : ''),
            'muted'
        ));

        const details = document.createElement('details');
        details.open = product.id === openProduct;
        details.append(element(
            'summary',
            'Manage production materials',
            'catalog-summary'
        ));

        for (const material of product.materials) {
            if (!window.RawahProductionExpenses.isSharedUtility(material)) {
                details.append(renderMaterial(product, material));
            }
        }

        const form = element('form', '', 'catalog-add-material');
        const name = textInput('name', 'Add material');
        const button = submitButton('+ Add material');
        const status = element('p', '', 'message');
        status.hidden = true;
        status.setAttribute('role', 'status');
        form.append(name.wrapper, button, status);

        wireSave(form, button, status, async () => {
            await Rawah.api(endpoint + '/' + product.id + '/materials', {
                method: 'POST',
                body: JSON.stringify({ name: name.input.value })
            });

            await loadProducts(product.id);
            message('Material added.');
        });

        details.append(form);
        card.append(editProductDetails(product), details,
            window.RawahProductionExpenses.expenseForm(product));
        return card;
    }

    async function loadProducts(openProduct = null) {
        const data = await Rawah.api(endpoint);
        const cards = node('product-cards');
        cards.replaceChildren();
        window.RawahProductionExpenses.syncProducts(data.products);

        for (const product of data.products) {
            cards.append(renderProduct(product, openProduct));
        }

        if (!data.products.length) {
            cards.append(element('p', 'No products found.', 'muted'));
        }
    }

    async function init() {
        const form = node('create-product');
        const button = form.querySelector('button[type="submit"]');
        const status = node('product-create-message');

        wireSave(form, button, status, async () => {
            const materials = node('product-materials').value
                .split(/\r?\n/)
                .map(item => item.trim())
                .filter(Boolean);

            const result = await Rawah.api(endpoint, {
                method: 'POST',
                body: JSON.stringify({
                    name: node('product-name').value,
                    bottle_ml: node('product-size').value,
                    materials
                })
            });

            form.reset();
            node('create-product-details').open = false;
            await loadProducts(result.id);
            message('Product created. It is available in stock, sales and expenses.');
        });

        await loadProducts();
    }

    return { init };
})();
