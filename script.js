// Global arrays to store data in memory
let stockData = [];
let orderReqData = [];
let autoRefreshInterval = null;
let previousOrderCount = null;
let isConfirmingOrderOk = false;

// Dynamic Base API URL (supports both localhost and Vercel hosting)
const API_BASE_URL = window.location.origin;

// Helper for consistent string comparison across req_no, it_code, item_size
function normKey(val) {
    return String(val ?? '').trim();
}

function escapeHtml(val) {
    return String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function escapeAttr(val) {
    return escapeHtml(val).replace(/`/g, '&#96;');
}

async function fetchJsonSafe(url, options = {}) {
    const response = await fetch(url, options);
    const rawText = await response.text();
    const contentType = (response.headers.get('content-type') || '').toLowerCase();

    let parsed = null;
    if (rawText) {
        try {
            parsed = JSON.parse(rawText);
        } catch (_) {
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${rawText.slice(0, 160)}`);
            }
            throw new Error(
                `Expected JSON from ${url} (content-type: ${contentType || 'unknown'}), got: ${rawText.slice(0, 160)}`
            );
        }
    }

    if (!response.ok) {
        const message =
            (parsed && (parsed.error || parsed.message)) ||
            rawText.slice(0, 160) ||
            `HTTP ${response.status}`;
        throw new Error(message);
    }

    return parsed;
}

// Execute on DOM Load
document.addEventListener('DOMContentLoaded', () => {
    const typeSelect = document.getElementById('itemTypeSelect');
    if (typeSelect) {
        typeSelect.addEventListener('change', () => {
            updateCategoryDropdown();
            filterStockItems();
        });
    }

    const catSelect = document.getElementById('itemCatSelect');
    if (catSelect) {
        catSelect.addEventListener('change', filterStockItems);
    }

    const stockSearch = document.getElementById('searchInput');
    if (stockSearch) {
        stockSearch.addEventListener('input', filterStockItems);
    }

    const ordSearch = document.getElementById('ordSearchInput');
    if (ordSearch) {
        ordSearch.addEventListener('input', () => fetchOrderReqData(false, false));
    }

    const filterTableNo = document.getElementById('filterTableNo');
    if (filterTableNo) {
        filterTableNo.addEventListener('change', () => fetchOrderReqData(false, false));
    }

    const filterReqNo = document.getElementById('filterReqNo');
    if (filterReqNo) {
        filterReqNo.addEventListener('change', () => fetchOrderReqData(false, false));
    }

    const form = document.getElementById('detailsForm');
    if (form) {
        form.addEventListener('submit', handleFormSubmit);
    }

    const cancelBtn = document.getElementById('cancelBtn');
    if (cancelBtn) {
        cancelBtn.addEventListener('click', resetForm);
    }

    const ordForm = document.getElementById('ordReqForm');
    if (ordForm) {
        ordForm.addEventListener('submit', handleOrdFormSubmit);
    }

    const ordCancelBtn = document.getElementById('ordCancelBtn');
    if (ordCancelBtn) {
        ordCancelBtn.addEventListener('click', resetOrdForm);
    }

    const picLinkInput = document.getElementById('inpPicLink');
    if (picLinkInput) {
        picLinkInput.addEventListener('input', updatePicturePreview);
    }

    const ordWorkspace = document.getElementById('orderReqWorkspace');
    if (ordWorkspace && ordWorkspace.style.display !== 'none') {
        showOrderReq();
    } else {
        showStockMast();
    }
});

// ==========================================================
// NOTIFICATION BELL SOUND (Web Audio API Chime)
// ==========================================================
function playBellSound() {
    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();

        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(880, audioCtx.currentTime);

        gainNode.gain.setValueAtTime(0.3, audioCtx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 1.2);

        oscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);

        oscillator.start();
        oscillator.stop(audioCtx.currentTime + 1.2);
    } catch (e) {
        console.log('AudioContext not allowed or supported yet:', e);
    }
}

// ==========================================================
// WORKSPACE SWITCHING MANAGEMENT
// ==========================================================
async function showStockMast() {
    stopAutoRefresh();
    const stockWorkspace = document.getElementById('stockMastWorkspace');
    const ordWorkspace = document.getElementById('orderReqWorkspace');

    if (ordWorkspace) ordWorkspace.style.display = 'none';
    if (stockWorkspace) {
        stockWorkspace.style.display = 'block';
        stockWorkspace.classList.remove('hidden-workspace');
    }

    await fetchStockData();
}

async function showOrderReq() {
    const stockWorkspace = document.getElementById('stockMastWorkspace');
    const ordWorkspace = document.getElementById('orderReqWorkspace');

    if (stockWorkspace) stockWorkspace.style.display = 'none';
    if (ordWorkspace) {
        ordWorkspace.style.display = 'block';
        ordWorkspace.classList.remove('hidden-workspace');
    }

    await fetchOrderReqData(false, true);
    startAutoRefresh();
}

function startAutoRefresh() {
    stopAutoRefresh();
    autoRefreshInterval = setInterval(() => {
        if (!isConfirmingOrderOk) {
            fetchOrderReqData(true, true);
        }
    }, 10000);
}

function stopAutoRefresh() {
    if (autoRefreshInterval) {
        clearInterval(autoRefreshInterval);
        autoRefreshInterval = null;
    }
}

// ==========================================================
// 1. STOCK_MAST: FETCH & DROPDOWNS
// ==========================================================
async function fetchStockData() {
    try {
        const data = await fetchJsonSafe(`${API_BASE_URL}/api/stock-view`, { cache: 'no-store' });
        stockData = Array.isArray(data) ? data : [];

        populateTypeDropdown(stockData);
        updateCategoryDropdown();
        filterStockItems();
    } catch (err) {
        console.error('Error loading stock data:', err);
    }
}

function populateTypeDropdown(data) {
    const typeSelect = document.getElementById('itemTypeSelect');
    if (!typeSelect) return;

    const currentSelectedType = typeSelect.value;
    const types = [...new Set(data.map(item => item.item_type).filter(Boolean))].sort();

    typeSelect.innerHTML = '<option value="">All Types</option>';
    types.forEach(type => {
        const opt = document.createElement('option');
        opt.value = type;
        opt.textContent = type;
        typeSelect.appendChild(opt);
    });

    if (types.some(t => t.toLowerCase() === currentSelectedType.toLowerCase())) {
        typeSelect.value = currentSelectedType;
    }
}

function updateCategoryDropdown() {
    const typeSelect = document.getElementById('itemTypeSelect');
    const catSelect = document.getElementById('itemCatSelect');
    if (!typeSelect || !catSelect) return;

    const selectedType = typeSelect.value.toLowerCase();

    const matchingItems = selectedType
        ? stockData.filter(item => item.item_type && item.item_type.toLowerCase() === selectedType)
        : stockData;

    const categories = [...new Set(matchingItems.map(item => item.item_cat).filter(Boolean))].sort();

    const currentSelectedCat = catSelect.value;
    catSelect.innerHTML = '<option value="">All Categories</option>';

    categories.forEach(cat => {
        const opt = document.createElement('option');
        opt.value = cat;
        opt.textContent = cat;
        catSelect.appendChild(opt);
    });

    if (categories.some(c => c.toLowerCase() === currentSelectedCat.toLowerCase())) {
        catSelect.value = currentSelectedCat;
    } else {
        catSelect.value = '';
    }
}

// ==========================================================
// 2. STOCK_MAST: RENDER TABLE & FILTERING
// ==========================================================
function renderTable(items) {
    const tbody = document.getElementById('tableData');
    if (!tbody) return;

    tbody.innerHTML = '';

    if (!items || items.length === 0) {
        tbody.innerHTML = '<tr><td colspan="12" style="text-align: center;">No matching stock records found.</td></tr>';
        return;
    }

    items.forEach((item, index) => {
        const tr = document.createElement('tr');

        const imageCell = item.pic_link
            ? `<img src="${escapeAttr(item.pic_link)}" alt="${escapeAttr(item.it_code)}" class="table-img-thumb" onerror="this.onerror=null; this.src=''; this.alt='No Image';">`
            : '<span style="color: #888;">N/A</span>';

        const stockStatus = (item.stock_in_hnd > 0) ? 'IN STOCK' : 'OUT OF STOCK';
        const statusClass = stockStatus === 'IN STOCK' ? 'status-in-stock' : 'status-out-of-stock';

        const safeCode = JSON.stringify(item.it_code ?? '');
        const safeSize = JSON.stringify(item.item_size ?? '');

        tr.innerHTML = `
            <td>${index + 1}</td>
            <td>${imageCell}</td>
            <td><strong>${escapeHtml(item.it_code || '')}</strong></td>
            <td>${escapeHtml(item.it_desc || '')}</td>
            <td>${escapeHtml(item.item_cat || '')}</td>
            <td>${escapeHtml(item.item_size || '')}</td>
            <td>${escapeHtml(item.it_unit || '')}</td>
            <td>${escapeHtml(item.stock_in_hnd ?? 0)}</td>
            <td>${escapeHtml(item.it_uprise_pur ?? 0)}</td>
            <td>${escapeHtml(item.it_uprise_sal ?? 0)}</td>
            <td><span class="${statusClass}">${stockStatus}</span></td>
            <td>
                <button type="button" class="btn-text-action" onclick='populateForm(${safeCode}, ${safeSize})'>[Edit]</button>
                <button type="button" class="btn-text-action" onclick='deleteStockItem(${safeCode}, ${safeSize})'>[Delete]</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function filterStockItems() {
    const typeValue = document.getElementById('itemTypeSelect')?.value.toLowerCase() || '';
    const catValue = document.getElementById('itemCatSelect')?.value.toLowerCase() || '';
    const searchValue = document.getElementById('searchInput')?.value.toLowerCase().trim() || '';

    const filtered = stockData.filter(item => {
        const matchesType = !typeValue || (item.item_type && item.item_type.toLowerCase() === typeValue);
        const matchesCat = !catValue || (item.item_cat && item.item_cat.toLowerCase() === catValue);

        const combinedCodeSize = `${item.it_code || ''} ${item.item_size || ''}`.toLowerCase();
        const matchesSearch = !searchValue || combinedCodeSize.includes(searchValue) ||
            (item.it_desc && item.it_desc.toLowerCase().includes(searchValue));

        return matchesType && matchesCat && matchesSearch;
    });

    renderTable(filtered);
}

function clearSearch() {
    const searchInput = document.getElementById('searchInput');
    const typeSelect = document.getElementById('itemTypeSelect');

    if (searchInput) searchInput.value = '';
    if (typeSelect) typeSelect.value = '';

    updateCategoryDropdown();
    renderTable(stockData);
}

function focusNewItem() {
    showStockMast();
    resetForm();
    const inpCode = document.getElementById('inpCode');
    if (inpCode) inpCode.focus();
}

// ==========================================================
// 3. STOCK_MAST: FORM POPULATION, SUBMIT & DELETE
// ==========================================================
function populateForm(itCode, itemSize) {
    const item = stockData.find(i => normKey(i.it_code) === normKey(itCode) && normKey(i.item_size) === normKey(itemSize));
    if (!item) return;

    document.getElementById('selectItCode').value = item.it_code || '';
    document.getElementById('selectItSize').value = item.item_size || '';

    document.getElementById('inpCode').value = item.it_code || '';
    document.getElementById('inpDesc').value = item.it_desc || '';
    document.getElementById('inpCat').value = item.item_cat || '';
    document.getElementById('inpSize').value = item.item_size || '';
    document.getElementById('inpUnit').value = item.it_unit || '';
    document.getElementById('inpType').value = item.item_type || '';
    document.getElementById('inpQty').value = item.stock_in_hnd ?? 0;
    document.getElementById('inpReorder').value = item.reorderlevel ?? 0;
    document.getElementById('inpOpenStock').value = item.open_stock ?? 0;
    document.getElementById('inpFowdQty').value = item.fowd_qty || '';
    document.getElementById('inpDayOpenBal').value = item.dayopenbal ?? 0;
    document.getElementById('inpDayCloseBal').value = item.dayclosebal ?? 0;
    document.getElementById('inpPurPrice').value = item.it_uprise_pur ?? 0;
    document.getElementById('inpSalPrice').value = item.it_uprise_sal ?? 0;

    document.getElementById('inpOpenStockDate').value = formatDateForInput(item.open_stock_date, true);
    document.getElementById('inpProcesDate').value = formatDateForInput(item.proces_date, true);
    document.getElementById('inpLastPurchDate').value = formatDateForInput(item.last_purch_date, false);

    document.getElementById('inpRack').value = item.rack_no || '';
    document.getElementById('inpUser').value = item.user_name || '';
    document.getElementById('inpSoftDrBeer').value = item.softdrbeer || '';
    document.getElementById('inpMapItCode').value = item.mapit_code || '';
    document.getElementById('inpTdSpecial').value = item.td_special || '';
    document.getElementById('inpPicLink').value = item.pic_link || '';
    document.getElementById('inpRemarks').value = item.remarks || '';

    updatePicturePreview();
}

function formatDateForInput(dateString, isDateTime) {
    if (!dateString) return '';
    const d = new Date(dateString);
    if (isNaN(d.getTime())) return '';
    const isoStr = d.toISOString();
    return isDateTime ? isoStr.substring(0, 16) : isoStr.substring(0, 10);
}

function formatDateTimeForDisplay(dateString) {
    if (!dateString) return '';
    const cleaned = String(dateString).trim().replace(/\s+/g, ' ');
    const match = cleaned.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    if (match) {
        const [, , monthStr, day, hours, minutes] = match;
        const monthName = months[parseInt(monthStr, 10) - 1] || monthStr;
        return `${monthName} ${day} ${hours}:${minutes}`;
    }

    const d = new Date(cleaned.replace(' ', 'T'));
    if (isNaN(d.getTime())) return '';

    const month = months[d.getMonth()];
    const day = String(d.getDate()).padStart(2, '0');
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');

    return `${month} ${day} ${hours}:${minutes}`;
}

function updatePicturePreview() {
    const picLink = document.getElementById('inpPicLink')?.value.trim();
    const imgPreview = document.getElementById('imgPreview');
    if (imgPreview) {
        if (picLink) {
            imgPreview.src = picLink;
            imgPreview.style.display = 'block';
        } else {
            imgPreview.src = '';
            imgPreview.style.display = 'none';
        }
    }
}

async function handleFormSubmit(e) {
    e.preventDefault();

    const origCode = document.getElementById('selectItCode').value;
    const origSize = document.getElementById('selectItSize').value;

    const itemData = {
        it_code: document.getElementById('inpCode').value,
        it_desc: document.getElementById('inpDesc').value,
        item_cat: document.getElementById('inpCat').value,
        item_size: document.getElementById('inpSize').value,
        it_unit: document.getElementById('inpUnit').value,
        item_type: document.getElementById('inpType').value,
        stock_in_hnd: parseFloat(document.getElementById('inpQty').value) || 0,
        reorderlevel: parseFloat(document.getElementById('inpReorder').value) || 0,
        open_stock: parseFloat(document.getElementById('inpOpenStock').value) || 0,
        fowd_qty: document.getElementById('inpFowdQty').value,
        dayopenbal: parseFloat(document.getElementById('inpDayOpenBal').value) || 0,
        dayclosebal: parseFloat(document.getElementById('inpDayCloseBal').value) || 0,
        it_uprise_pur: parseFloat(document.getElementById('inpPurPrice').value) || 0,
        it_uprise_sal: parseFloat(document.getElementById('inpSalPrice').value) || 0,
        open_stock_date: document.getElementById('inpOpenStockDate').value || null,
        proces_date: document.getElementById('inpProcesDate').value || null,
        last_purch_date: document.getElementById('inpLastPurchDate').value || null,
        rack_no: document.getElementById('inpRack').value,
        user_name: document.getElementById('inpUser').value,
        softdrbeer: document.getElementById('inpSoftDrBeer').value,
        mapit_code: document.getElementById('inpMapItCode').value,
        td_special: document.getElementById('inpTdSpecial').value,
        pic_link: document.getElementById('inpPicLink').value,
        remarks: document.getElementById('inpRemarks').value
    };

    const isEditing = Boolean(origCode && origSize);
    const url = isEditing
        ? `${API_BASE_URL}/api/stock/${encodeURIComponent(origCode)}/${encodeURIComponent(origSize)}`
        : `${API_BASE_URL}/api/stock`;

    const method = isEditing ? 'PUT' : 'POST';

    try {
        await fetchJsonSafe(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(itemData)
        });

        alert(`Item ${isEditing ? 'updated' : 'created'} successfully!`);
        resetForm();
        fetchStockData();
    } catch (err) {
        console.error('Error saving stock item:', err);
        alert(`Could not save item. ${err.message}`);
    }
}

async function deleteStockItem(itCode, itemSize) {
    if (!confirm(`Are you sure you want to delete item ${itCode} (${itemSize})?`)) return;

    try {
        await fetchJsonSafe(
            `${API_BASE_URL}/api/stock/${encodeURIComponent(itCode)}/${encodeURIComponent(itemSize)}`,
            { method: 'DELETE' }
        );

        alert('Item deleted successfully!');
        fetchStockData();
    } catch (err) {
        console.error('Error deleting stock item:', err);
        alert(`Could not delete item. ${err.message}`);
    }
}

function resetForm() {
    const form = document.getElementById('detailsForm');
    if (form) form.reset();
    document.getElementById('selectItCode').value = '';
    document.getElementById('selectItSize').value = '';
    updatePicturePreview();
}

// ==========================================================
// 4. ORDER REQUEST (ord_req): FETCH & RENDER
// ==========================================================
async function fetchOrderReqData(isSilent = false, isBackground = false) {
    try {
        const searchValue = document.getElementById('ordSearchInput')?.value.trim() || '';
        const tableNoValue = document.getElementById('filterTableNo')?.value || '';
        const reqNoValue = document.getElementById('filterReqNo')?.value || '';

        const params = new URLSearchParams();
        if (searchValue) params.append('search', searchValue);
        if (tableNoValue) params.append('table_no', tableNoValue);
        if (reqNoValue) params.append('req_no', reqNoValue);

        const data = await fetchJsonSafe(`${API_BASE_URL}/api/ord-req?${params.toString()}`, {
            cache: 'no-store'
        });
        const list = Array.isArray(data) ? data : [];

        orderReqData = list.sort((a, b) => {
            const dateA = new Date(a.req_date || 0);
            const dateB = new Date(b.req_date || 0);
            if (dateB - dateA !== 0) return dateB - dateA;

            const reqNoCompare = String(b.req_no || '').localeCompare(String(a.req_no || ''));
            if (reqNoCompare !== 0) return reqNoCompare;

            const itCodeCompare = String(b.it_code || '').localeCompare(String(a.it_code || ''));
            if (itCodeCompare !== 0) return itCodeCompare;

            return String(a.item_size || '').localeCompare(String(b.item_size || ''));
        });

        if (isBackground) {
            if (previousOrderCount !== null && orderReqData.length > previousOrderCount) {
                playBellSound();
            }
        }
        previousOrderCount = orderReqData.length;

        populateOrderReqDropdownOptions(orderReqData);
        renderOrdTable(orderReqData);
    } catch (err) {
        if (!isSilent) {
            console.error('Error loading order request data:', err);
        }
    }
}

function populateOrderReqDropdownOptions(data) {
    const tableNoSelect = document.getElementById('filterTableNo');
    const reqNoSelect = document.getElementById('filterReqNo');

    if (!tableNoSelect || !reqNoSelect) return;

    const currentTable = tableNoSelect.value;
    const currentReqNo = reqNoSelect.value;

    const uniqueTables = [...new Set(data.map(item => item.table_no))].filter(Boolean).sort();
    const uniqueReqNos = [...new Set(data.map(item => item.req_no))].filter(Boolean).sort((a, b) => b.localeCompare(a));

    tableNoSelect.innerHTML = '<option value="">All Tables</option>';
    uniqueTables.forEach(table => {
        const opt = document.createElement('option');
        opt.value = table;
        opt.textContent = table;
        tableNoSelect.appendChild(opt);
    });
    if (uniqueTables.includes(currentTable)) tableNoSelect.value = currentTable;

    reqNoSelect.innerHTML = '<option value="">All Req Nos</option>';
    uniqueReqNos.forEach(reqNo => {
        const opt = document.createElement('option');
        opt.value = reqNo;
        opt.textContent = reqNo;
        reqNoSelect.appendChild(opt);
    });
    if (uniqueReqNos.includes(currentReqNo)) reqNoSelect.value = currentReqNo;
}

function getStatusColor(statusUpper) {
    if (statusUpper === 'SERVED' || statusUpper === 'COMPLETED') return '#059669';
    if (statusUpper.includes('HND') || statusUpper.includes('HANDOVER')) return '#d97706';
    if (statusUpper.includes('KITCHEN')) return '#0275d8';
    if (statusUpper.includes('BAR')) return '#5cb85c';
    return '#d9534f';
}

function renderOrdTable(items) {
    const tbody = document.getElementById('ordTableData');
    if (!tbody) return;

    tbody.innerHTML = '';

    if (!items || items.length === 0) {
        tbody.innerHTML = '<tr><td colspan="12" style="text-align: center;">No order requests found.</td></tr>';
        return;
    }

    items.forEach((item, index) => {
        const tr = document.createElement('tr');
        const reqDateTimeFormatted = formatDateTimeForDisplay(item.req_date);

        const rawStatus = String(item.status || 'PENDING').trim();
        const currentStatus = rawStatus.toUpperCase();
        let okButtonHtml = '';

        const safeReqNo = JSON.stringify(item.req_no ?? '');
        const safeItCode = JSON.stringify(item.it_code ?? '');
        const safeSize = JSON.stringify(item.item_size ?? '');

        if (currentStatus === 'PENDING') {
            const isOk = item.req_ok === true || String(item.req_ok).toLowerCase() === 'true';
            if (isOk) {
                okButtonHtml = '<span style="color: green; font-weight: bold; margin-left: 5px;">[OK ✓]</span>';
            } else {
                okButtonHtml = `<button type="button" class="btn-text-action" style="margin-left: 5px;" onclick='setOrderReqOk(${safeReqNo}, ${safeItCode}, ${safeSize})'>[OK]</button>`;
            }
        }

        const statusColor = getStatusColor(currentStatus);
        const statusCellHtml = `<span style="color: ${statusColor}; font-weight: bold;">${escapeHtml(rawStatus)}</span>`;
        const userVal = item.user || item.user_name || '';

        tr.innerHTML = `
            <td>${index + 1}</td>
            <td><strong>${escapeHtml(item.req_no || '')}</strong></td>
            <td>${escapeHtml(reqDateTimeFormatted)}</td>
            <td>${escapeHtml(item.table_no || '')}</td>
            <td><strong>${escapeHtml(item.it_code || '')}</strong></td>
            <td>${escapeHtml(item.it_desc || '')}</td>
            <td>${escapeHtml(item.item_size || '')}</td>
            <td>${escapeHtml(item.qty ?? item.req_qty ?? 0)}</td>
            <td>${escapeHtml(item.teleno || '')}</td>
            <td>${escapeHtml(userVal)}</td>
            <td>
                ${statusCellHtml}
                ${okButtonHtml}
            </td>
            <td>
                <button type="button" class="btn-text-action" onclick='populateOrdForm(${safeReqNo}, ${safeItCode}, ${safeSize})'>[Edit]</button>
                <button type="button" class="btn-text-action" onclick='deleteOrderReq(${safeReqNo}, ${safeItCode}, ${safeSize})'>[Delete]</button>
            </td>
        `;

        tr.addEventListener('click', (e) => {
            if (e.target.closest('button, a')) return;
            populateOrdForm(item.req_no ?? '', item.it_code ?? '', item.item_size ?? '');
        });

        tbody.appendChild(tr);
    });
}

async function setOrderReqOk(reqNo, itCode, itemSize) {
    const item = orderReqData.find(i =>
        normKey(i.req_no) === normKey(reqNo) &&
        normKey(i.it_code) === normKey(itCode) &&
        normKey(i.item_size) === normKey(itemSize)
    );
    if (!item) return;

    isConfirmingOrderOk = true;
    try {
        const updatedPayload = {
            ...item,
            orig_req_no: normKey(item.req_no),
            orig_it_code: normKey(item.it_code),
            orig_item_size: normKey(item.item_size),
            item_size: normKey(item.item_size),
            req_ok: true,
            req_date: item.req_date ? formatDateForInput(item.req_date, true) : null
        };

        await fetchJsonSafe(`${API_BASE_URL}/api/ord-req`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updatedPayload)
        });

        await fetchOrderReqData(false, false);
    } catch (err) {
        console.error('Error setting req_ok:', err);
        alert(`Could not confirm order: ${err.message}`);
    } finally {
        isConfirmingOrderOk = false;
    }
}

function filterOrderRequests() {
    fetchOrderReqData(false, false);
}

function clearOrdSearch() {
    const searchInput = document.getElementById('ordSearchInput');
    const filterTableNo = document.getElementById('filterTableNo');
    const filterReqNo = document.getElementById('filterReqNo');

    if (searchInput) searchInput.value = '';
    if (filterTableNo) filterTableNo.value = '';
    if (filterReqNo) filterReqNo.value = '';

    fetchOrderReqData(false, false);
}

// ==========================================================
// 5. ORDER REQUEST (ord_req): FORM POPULATION, SUBMIT & DELETE
// ==========================================================
function populateOrdForm(reqNo, itCode, itemSize) {
    const item = orderReqData.find(i =>
        normKey(i.req_no) === normKey(reqNo) &&
        (!normKey(itCode) || normKey(i.it_code) === normKey(itCode)) &&
        (itemSize === undefined || normKey(i.item_size) === normKey(itemSize))
    );
    if (!item) return;

    const origReqNoEl = document.getElementById('selectOrdReqNo');
    const origItCodeEl = document.getElementById('selectOrdItCode');
    const origSizeEl = document.getElementById('selectOrdItSize');

    if (origReqNoEl) origReqNoEl.value = normKey(item.req_no);
    if (origItCodeEl) origItCodeEl.value = normKey(item.it_code);
    if (origSizeEl) origSizeEl.value = normKey(item.item_size);

    document.getElementById('inpOrdReqNo').value = item.req_no || '';
    document.getElementById('inpOrdReqDate').value = formatDateForInput(item.req_date, true);

    const tableNoInput = document.getElementById('inpOrdTableNo');
    if (tableNoInput) tableNoInput.value = item.table_no || '';

    document.getElementById('inpOrdItCode').value = item.it_code || '';
    document.getElementById('inpOrdItDesc').value = item.it_desc || '';
    document.getElementById('inpOrdItSize').value = item.item_size || '';
    document.getElementById('inpOrdReqQty').value = item.qty ?? item.req_qty ?? 0;
    document.getElementById('inpOrdUnit').value = item.it_unit || '';

    const teleInput = document.getElementById('inpOrdTeleNo');
    if (teleInput) teleInput.value = item.teleno || '';

    const userInput = document.getElementById('inpOrdUser');
    if (userInput) userInput.value = item.user || item.user_name || '';

    document.getElementById('inpOrdStatus').value = item.status || 'PENDING';

    const reqOkSelect = document.getElementById('inpOrdReqOk');
    if (reqOkSelect) reqOkSelect.value = String(Boolean(item.req_ok));

    document.getElementById('inpOrdRemarks').value = item.remarks || '';
}

async function handleOrdFormSubmit(e) {
    e.preventDefault();

    const origReqNo = normKey(document.getElementById('selectOrdReqNo')?.value);
    const origItCode = normKey(document.getElementById('selectOrdItCode')?.value);
    const origItemSize = normKey(document.getElementById('selectOrdItSize')?.value);

    const teleInput = document.getElementById('inpOrdTeleNo');
    const tableNoInput = document.getElementById('inpOrdTableNo');
    const userInput = document.getElementById('inpOrdUser');
    const reqOkSelect = document.getElementById('inpOrdReqOk');

    const reqData = {
        orig_req_no: origReqNo,
        orig_it_code: origItCode,
        orig_item_size: origItemSize,
        req_no: normKey(document.getElementById('inpOrdReqNo').value),
        req_date: document.getElementById('inpOrdReqDate').value,
        table_no: tableNoInput ? normKey(tableNoInput.value) : '',
        it_code: normKey(document.getElementById('inpOrdItCode').value),
        it_desc: document.getElementById('inpOrdItDesc').value,
        item_size: normKey(document.getElementById('inpOrdItSize').value),
        qty: parseFloat(document.getElementById('inpOrdReqQty').value) || 0,
        it_unit: normKey(document.getElementById('inpOrdUnit').value),
        teleno: teleInput ? normKey(teleInput.value) : '',
        user: userInput ? normKey(userInput.value) : '',
        user_name: userInput ? normKey(userInput.value) : '',
        status: document.getElementById('inpOrdStatus').value,
        req_ok: reqOkSelect ? (reqOkSelect.value === 'true') : false,
        remarks: document.getElementById('inpOrdRemarks').value
    };

    const isEditing = Boolean(origReqNo);
    const method = isEditing ? 'PUT' : 'POST';

    try {
        await fetchJsonSafe(`${API_BASE_URL}/api/ord-req`, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reqData)
        });

        alert(`Order request ${isEditing ? 'updated' : 'created'} successfully!`);
        resetOrdForm();
        fetchOrderReqData(false, false);
    } catch (err) {
        console.error('Error saving order request:', err);
        alert(`Could not save order request. ${err.message}`);
    }
}

async function deleteOrderReq(reqNo, itCode, itemSize) {
    if (!confirm(`Are you sure you want to delete order request ${reqNo} (${itCode})?`)) return;

    const encodedReq = encodeURIComponent(normKey(reqNo));
    const encodedCode = encodeURIComponent(normKey(itCode));
    const encodedSize = encodeURIComponent(normKey(itemSize));

    try {
        await fetchJsonSafe(`${API_BASE_URL}/api/ord-req/${encodedReq}/${encodedCode}/${encodedSize}`, {
            method: 'DELETE'
        });

        alert('Order request deleted successfully!');
        fetchOrderReqData(false, false);
    } catch (err) {
        console.error('Error deleting order request:', err);
        alert(`Could not delete order request. ${err.message}`);
    }
}

function resetOrdForm() {
    const form = document.getElementById('ordReqForm');
    if (form) form.reset();

    const origReqNoEl = document.getElementById('selectOrdReqNo');
    const origItCodeEl = document.getElementById('selectOrdItCode');
    const origSizeEl = document.getElementById('selectOrdItSize');

    if (origReqNoEl) origReqNoEl.value = '';
    if (origItCodeEl) origItCodeEl.value = '';
    if (origSizeEl) origSizeEl.value = '';
}
