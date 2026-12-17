// A self-contained PDF renderer for the Share button. No third-party service.
// Canvas preserves the rupee sign and local-language names without PDF fonts.
window.RawahBillShare = (() => {
    const width = 620;
    const height = 877;
    const margin = 34;
    const contentWidth = width - margin * 2;

    function wrap(ctx, value, maxWidth) {
        const lines = [];
        let line = '';
        for (const char of String(value)) {
            if (char === '\n' || (line && ctx.measureText(line + char).width > maxWidth)) {
                lines.push(line);
                line = '';
                if (char === '\n') {
                    continue;
                }
            }
            line += char;
        }
        if (line || !lines.length) {
            lines.push(line);
        }
        return lines;
    }

    // Each JPEG is embedded as one A4 PDF page. Track offsets in bytes,
    // not characters, so the PDF remains valid for all bill contents.
    function buildPdf(images) {
        if (!images.length) {
            throw new Error('No bill pages were generated.');
        }
        const encoder = new TextEncoder();
        const chunks = [];
        const offsets = [0];
        let length = 0;

        function append(value) {
            const bytes = typeof value === 'string' ? encoder.encode(value) : value;
            chunks.push(bytes);
            length += bytes.byteLength;
        }

        function object(id, body, stream = null) {
            offsets[id] = length;
            append(id + ' 0 obj\n' + body);
            if (stream) {
                append('\nstream\n');
                append(stream);
                append('\nendstream');
            }
            append('\nendobj\n');
        }

        append('%PDF-1.4\n');
        object(1, '<< /Type /Catalog /Pages 2 0 R >>');
        const pages = images.map((image, index) => (3 + index * 3) + ' 0 R');
        object(2, '<< /Type /Pages /Count ' + images.length +
            ' /Kids [' + pages.join(' ') + '] >>');

        images.forEach((image, index) => {
            const id = 3 + index * 3;
            object(id, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89]' +
                ' /Resources << /XObject << /Bill ' + (id + 1) + ' 0 R >> >>' +
                ' /Contents ' + (id + 2) + ' 0 R >>');
            object(id + 1, '<< /Type /XObject /Subtype /Image /Width ' + image.width +
                ' /Height ' + image.height + ' /ColorSpace /DeviceRGB' +
                ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
                image.bytes.byteLength + ' >>', image.bytes);
            const commands = encoder.encode('q\n595.28 0 0 841.89 0 0 cm\n/Bill Do\nQ\n');
            object(id + 2, '<< /Length ' + commands.byteLength + ' >>', commands);
        });

        const xref = length;
        append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
        for (const offset of offsets.slice(1)) {
            append(String(offset).padStart(10, '0') + ' 00000 n \n');
        }
        append('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\n');
        append('startxref\n' + xref + '\n%%EOF\n');
        return new Blob(chunks, { type: 'application/pdf' });
    }

    async function generate(bill) {
        const format = window.RawahBillingFormat;
        const logo = new Image();
        logo.src = '/images/rawah-logo.webp';
        await logo.decode();
        const images = [];
        let canvas;
        let ctx;
        let y;

        function font(size = 16, bold = false) {
            ctx.font = (bold ? '700 ' : '400 ') + size + 'px system-ui, sans-serif';
            ctx.fillStyle = '#14251b';
        }

        function text(value, x, baseline, maxWidth, align = 'left') {
            ctx.textAlign = align;
            ctx.fillText(String(value), x, baseline, maxWidth);
            ctx.textAlign = 'left';
        }

        function line() {
            ctx.fillStyle = '#d3ded4';
            ctx.fillRect(margin, y, contentWidth, 1);
            y += 12;
        }

        async function finishPage() {
            font(12);
            text('RAWAH · ' + bill.bill_number + ' · Page ' + (images.length + 1),
                width / 2, height - 22, contentWidth, 'center');
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .94));
            if (!blob) {
                throw new Error('Could not generate bill PDF.');
            }
            images.push({ width: canvas.width, height: canvas.height,
                bytes: new Uint8Array(await blob.arrayBuffer()) });
            canvas.width = 1;
            canvas.height = 1;
        }

        function startPage() {
            canvas = document.createElement('canvas');
            canvas.width = width * 2;
            canvas.height = height * 2;
            ctx = canvas.getContext('2d');
            ctx.scale(2, 2);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(logo, width / 2 - 32, 24, 64, 64);
            font(22, true);
            text('RAWAH ENTERPRISES', width / 2, 113, contentWidth, 'center');
            font(14);
            text('DELIVERY BILL' + (images.length ? ' — continued' : ''),
                width / 2, 135, contentWidth, 'center');
            y = 153;
            line();
            font(15, true);
            text(bill.bill_number, margin, y + 14, 300);
            text(format.date(bill.delivery_date), width - margin, y + 14, 180, 'right');
            y += 32;
        }

        async function space(needed) {
            if (y + needed > height - 52) {
                await finishPage();
                startPage();
            }
        }

        async function paragraph(value, bold = false, size = 16) {
            font(size, bold);
            const lines = wrap(ctx, value, contentWidth);
            for (const value of lines) {
                await space(size + 7);
                font(size, bold);
                text(value, margin, y + size, contentWidth);
                y += size + 7;
            }
        }

        function row(label, qty, rate, amount, bold = false) {
            font(14, bold);
            text(label, margin, y + 16, 200);
            text(qty, 300, y + 16, 66, 'right');
            text(rate, 425, y + 16, 115, 'right');
            text(amount, width - margin, y + 16, 148, 'right');
            y += 29;
        }

        startPage();
        await paragraph('Delivered to', true, 14);
        await paragraph(bill.shop_name, true);
        if (bill.address) {
            await paragraph(bill.address);
        }
        y += 10;

        for (const item of bill.items) {
            font(16, true);
            const title = wrap(ctx, item.product_name + ' · ' + item.bottle_ml + ' ml', contentWidth - 16);
            await space(30 + title.length * 22 + 3 * 29 + 18);
            row('Description', 'Qty', 'Rate', 'Amount', true);
            ctx.fillStyle = '#eef3ee';
            ctx.fillRect(margin, y, contentWidth, title.length * 22 + 8);
            font(16, true);
            for (const part of title) {
                text(part, margin + 8, y + 20, contentWidth - 16);
                y += 22;
            }
            y += 8;
            row('Bottles sold', item.sold_qty, format.money(item.rate), format.money(item.sale_amount));
            row('Free samples', item.sample_qty, format.money('0'), format.money('0'));
            row('Replacements', item.replacement_qty, format.money('0'), format.money('0'));
            y += 12;
        }

        await space(85);
        line();
        font(16, true);
        text('Total bottles delivered', margin, y + 17, 300);
        text(bill.total_bottles, width - margin, y + 17, 200, 'right');
        y += 30;
        font(19, true);
        text('Total bill amount', margin, y + 18, 280);
        text(format.money(bill.total_amount), width - margin, y + 18, 250, 'right');
        y += 40;
        await paragraph('Free samples and replacements are not charged. This bill shows the value of this delivery, not the shop’s total outstanding balance or payment status.', false, 13);
        await paragraph('Delivered by: ' + bill.delivered_by, true);
        await paragraph('Thank you for your business!', true);
        await finishPage();
        return buildPdf(images);
    }

    function download(file) {
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = file.name;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    async function share(file) {
        const data = { files: [file], title: 'RAWAH delivery bill' };
        if (window.isSecureContext && typeof navigator.share === 'function' &&
            typeof navigator.canShare === 'function' && navigator.canShare(data)) {
            try {
                await navigator.share(data);
                return 'Share sheet opened successfully.';
            } catch (error) {
                if (error.name === 'AbortError') {
                    return 'Sharing cancelled.';
                }
            }
        }
        download(file);
        return 'PDF download requested. Share it from your phone’s Downloads. Direct sharing needs a supported HTTPS browser.';
    }

    return { generate, buildPdf, share };
})();
