/* Select layers from a native PSD import without changing their footage sources. */
var F2APhotoshopSourceLinks = (function () {
    function keepOnly(comp, selected) {
        var keep = {}, allInComp = true;
        for (var i = 0; i < selected.length; i++) {
            var entry = selected[i];
            if (entry.comp.id === comp.id) keep[entry.layer.index] = true;
            else allInComp = false;
        }
        for (var j = comp.numLayers; j >= 1; j--) {
            if (keep[j]) continue;
            var unwanted = comp.layer(j);
            if (unwanted.locked) unwanted.locked = false;
            unwanted.remove();
        }
        if (allInComp) return;

        var previousSelection = comp.selectedLayers;
        for (var s = 0; s < previousSelection.length; s++) previousSelection[s].selected = false;
        // A child of an unselected group is sent as an independent layer.
        for (var k = selected.length - 1; k >= 0; k--) {
            var record = selected[k], layer = record.layer;
            var inComp = record.comp.id === comp.id;
            if (!inComp) {
                layer.copyToComp(comp);
                layer = comp.layer(1);
            }
            if (inComp || record.releaseClipping) {
                var locked = layer.locked;
                if (locked) layer.locked = false;
                try {
                    if (inComp && layer.index !== 1) layer.moveToBeginning();
                    if (record.releaseClipping) layer.preserveTransparency = false;
                } finally { if (locked) layer.locked = true; }
            }
        }
    }

    function collectClipping(layer, entry, owner, selected) {
        var comp = layer.source;
        var layers = collect(comp, entry.clipping);
        var last = layers[layers.length - 1];
        // AE creates a precomp for a Photoshop clipping stack. Keep that precomp
        // when both the base and a clipped layer are selected together.
        var keepClipping = (layers.length > 1 || entry.keepBaseOptions) &&
            last.comp.id === comp.id && last.layer.index === comp.numLayers;
        for (var i = 0; keepClipping && i < layers.length; i++) keepClipping = layers[i].comp.id === comp.id;
        if (keepClipping) {
            keepOnly(comp, layers);
            selected.push({layer: layer, comp: owner});
        } else {
            for (var j = 0; j < layers.length; j++) {
                layers[j].releaseClipping = true;
                selected.push(layers[j]);
            }
        }
    }

    function hasSelection(entry) {
        if (entry.selected || entry.children) return true;
        for (var i = 0; entry.clipping && i < entry.clipping.length; i++) {
            if (hasSelection(entry.clipping[i])) return true;
        }
        return false;
    }

    function collect(comp, layout) {
        var selected = [];
        for (var i = 0; i < layout.length; i++) {
            var entry = layout[i];
            if (!hasSelection(entry)) continue;
            var index = entry.index || i + 1, layer = index <= comp.numLayers && comp.layer(index);
            // AE localizes the special PSD Background layer. Match it by stack position.
            if (!layer || (!entry.background && layer.name !== entry.name) ||
                ((layer.source instanceof CompItem) !== !!(entry.group || entry.clipping))) {
                throw Error('AE 无法匹配图层「' + entry.name + '」。');
            }
            if (entry.clipping) collectClipping(layer, entry, comp, selected);
            else if (entry.selected) selected.push({layer: layer, comp: comp});
            else if (entry.children) {
                var children = collect(layer.source, entry.children);
                if (entry.keepGroup && children.length) {
                    keepOnly(layer.source, children);
                    selected.push({layer: layer, comp: comp});
                } else selected = selected.concat(children);
            }
        }
        return selected;
    }

    function retain(comp, layout) {
        var selected = collect(comp, layout);
        if (!selected.length) throw Error('PSD 没有可导入的图层。');
        keepOnly(comp, selected);
    }

    return {retain: retain};
})();
