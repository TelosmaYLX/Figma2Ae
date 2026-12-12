/* ExtendScript host for the Photoshop CEP panel. All edits are made on a duplicate. */
var F2AClassicPS = (function () {
    var type = stringIDToTypeID;
    function json(value) {
        if (value === null || typeof value === 'number' || typeof value === 'boolean') return String(value);
        if (typeof value === 'string') return '"' + value.replace(/["\\\x00-\x1f\u2028\u2029]/g, function (c) {
            return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4);
        }) + '"';
        var result = [], i;
        if (value instanceof Array) {
            for (i = 0; i < value.length; i++) result.push(json(value[i]));
            return '[' + result.join(',') + ']';
        }
        for (i in value) if (value.hasOwnProperty(i)) result.push(json(i) + ':' + json(value[i]));
        return '{' + result.join(',') + '}';
    }
    function reply(fn) {
        return function () {
            try { return json({value: fn.apply(null, arguments)}); }
            catch (e) { return json({error: e.message || String(e)}); }
        };
    }
    function activeProperty(key) {
        var ref = new ActionReference();
        ref.putProperty(type('property'), type(key));
        ref.putEnumerated(type('document'), type('ordinal'), type('targetEnum'));
        return executeActionGet(ref);
    }
    function layerProperty(id, key) {
        var ref = new ActionReference();
        ref.putProperty(type('property'), type(key));
        ref.putIdentifier(type('layer'), id);
        return executeActionGet(ref);
    }
    function layerInfo(layer) {
        var ref = new ActionReference();
        ref.putIdentifier(type('layer'), layer.id);
        return executeActionGet(ref);
    }
    function activeId() { return activeProperty('documentID').getInteger(type('documentID')); }
    function active(id) {
        if (!app.documents.length || activeId() !== id) throw Error('Photoshop 文档已切换，请重新发送。');
        return app.activeDocument;
    }
    function localDocumentPath(doc) {
        try {
            var file = doc.fullName;
            if (file.exists && /^[a-z]:\\.*\.ps[db]$/i.test(file.fsName)) return file.fsName;
        } catch (e) {} // An unsaved document has no fullName.
        return '';
    }
    function selection() {
        if (!app.documents.length) return null;
        var doc = app.activeDocument, key = type('targetLayersIDs');
        var list = activeProperty('targetLayersIDs').getList(key), ids = [], groups = 0;
        for (var i = 0; i < list.count; i++) {
            var id = list.getReference(i).getIdentifier();
            ids.push(id);
            if (list.count > 1 && layerProperty(id, 'layerSection').getEnumerationValue(type('layerSection')) === type('layerSectionStart')) groups++;
        }
        if (ids.length === 1 && doc.activeLayer.typename === 'LayerSet') groups++;
        return {documentId: activeId(), ids: ids, groupCount: groups, file: localDocumentPath(doc),
            name: ids.length === 1 ? doc.activeLayer.name : doc.name.replace(/\.(psd|psb)$/i, '')};
    }
    function enabledMask(info, present, enabled) {
        return info.hasKey(type(present)) && info.getBoolean(type(present)) &&
            (!info.hasKey(type(enabled)) || info.getBoolean(type(enabled)));
    }
    function tree(documentId, linkedFile) {
        var doc = active(documentId);
        if (linkedFile && (!doc.saved || localDocumentPath(doc) !== linkedFile)) throw Error('请先保存 PSD。');
        function layersOf(parent) {
            var layers = [], list = parent.layers;
            for (var i = 0; i < list.length; i++) {
                var layer = list[i], item = {id: layer.id, name: layer.name};
                if (layer.typename === 'LayerSet') {
                    item.kind = 'group';
                    var clipping = layerInfo(layer);
                    item.isClippingMask = clipping.hasKey(type('group')) && clipping.getBoolean(type('group'));
                    if (enabledMask(clipping, 'hasUserMask', 'userMaskEnabled') ||
                        enabledMask(clipping, 'hasVectorMask', 'vectorMaskEnabled')) item.masked = true;
                    item.layers = layersOf(layer);
                } else {
                    item.isBackgroundLayer = layer.isBackgroundLayer;
                    item.isClippingMask = !item.isBackgroundLayer && layer.grouped;
                }
                layers.push(item);
            }
            return layers;
        }
        return {layers: layersOf(doc)};
    }
    function removeLayer(layer) {
        if (layer.typename !== 'LayerSet') { layer.remove(); return; }
        var cmd = new ActionDescriptor(), ref = new ActionReference();
        ref.putIdentifier(type('layer'), layer.id);
        cmd.putReference(type('null'), ref);
        cmd.putBoolean(type('deleteContained'), true);
        executeAction(type('delete'), cmd, DialogModes.NO);
    }
    function isolate(parent, flags, ancestor) {
        var layers = [], i;
        for (i = 0; i < parent.layers.length; i++) layers.push(parent.layers[i]);
        if (layers.length !== flags.length) throw Error('Photoshop 图层已变化，请重新发送。');
        for (i = 0; i < layers.length; i++) {
            var layer = layers[i], flag = flags[i];
            if (flag.selected || flag.masked) {
                if (ancestor || flag.masked) {
                    var locked = layer.allLocked;
                    if (locked) layer.allLocked = false;
                    if (flag.masked) isolate(layer, flag.children, null);
                    if (ancestor) layer.move(ancestor, ElementPlacement.PLACEBEFORE);
                    if (locked) layer.allLocked = true;
                }
            } else if (!ancestor || flag.keep) {
                if (layer.allLocked) layer.allLocked = false;
                if (flag.keep) isolate(layer, flag.children, ancestor || layer);
                if (!ancestor) removeLayer(layer);
            }
        }
    }
    function pathParts(layer) {
        var ref = new ActionReference();
        ref.putEnumerated(type('path'), type('path'), type('vectorMask'));
        ref.putIdentifier(type('layer'), layer.id);
        return executeActionGet(ref).getObjectValue(type('pathContents')).getList(type('pathComponents'));
    }
    function coveringRectangle(group) {
        var parts = pathParts(group);
        if (parts.count !== 1) return null;
        var part = parts.getObjectValue(0), paths = part.getList(type('subpathListKey'));
        if (part.getEnumerationValue(type('shapeOperation')) !== type('add') || paths.count !== 1) return null;
        var path = paths.getObjectValue(0), points = path.getList(type('points'));
        if (!path.getBoolean(type('closedSubpath')) || points.count !== 4) return null;
        var x = [], y = [], handles = ['forward', 'backward'];
        for (var i = 0; i < 4; i++) {
            var point = points.getObjectValue(i), anchor = point.getObjectValue(type('anchor'));
            x[i] = anchor.getUnitDoubleValue(type('horizontal')); y[i] = anchor.getUnitDoubleValue(type('vertical'));
            for (var h = 0; h < handles.length; h++) {
                if (!point.hasKey(type(handles[h]))) continue;
                var handle = point.getObjectValue(type(handles[h]));
                if (handle.getUnitDoubleValue(type('horizontal')) !== x[i] || handle.getUnitDoubleValue(type('vertical')) !== y[i]) return null;
            }
        }
        for (var k = 0; k < 4; k++) {
            var prev = (k + 3) % 4, next = (k + 1) % 4;
            if (!((x[prev] === x[k] && y[prev] !== y[k] && x[next] !== x[k] && y[next] === y[k]) ||
                  (y[prev] === y[k] && x[prev] !== x[k] && y[next] !== y[k] && x[next] === x[k]))) return null;
        }
        return [Math.min.apply(null, x), Math.min.apply(null, y), Math.max.apply(null, x), Math.max.apply(null, y)];
    }
    function bounded(group) {
        for (var i = 0; i < group.layers.length; i++) {
            var child = group.layers[i];
            if (!child.visible) return false;
            if (child.typename === 'LayerSet') { if (!bounded(child)) return false; continue; }
            var kind = child.kind;
            if (kind !== LayerKind.NORMAL && kind !== LayerKind.SMARTOBJECT && kind !== LayerKind.TEXT &&
                kind !== LayerKind.SOLIDFILL && kind !== LayerKind.GRADIENTFILL && kind !== LayerKind.PATTERNFILL) return false;
        }
        return true;
    }
    function setVectorMask(group, enabled) {
        var ref = new ActionReference(), cmd = new ActionDescriptor(), value = new ActionDescriptor();
        ref.putIdentifier(type('layer'), group.id);
        cmd.putReference(type('null'), ref);
        value.putBoolean(type('vectorMaskEnabled'), enabled);
        cmd.putObject(type('to'), type('layer'), value);
        executeAction(type('set'), cmd, DialogModes.NO);
    }
    function prepareGroup(doc, group, canReadMasks) {
        var info = layerInfo(group);
        if (!canReadMasks && info.getBoolean(type('hasUserMask')) && info.getBoolean(type('userMaskEnabled')))
            throw Error('请更新 AE 的 F2A 面板以导入组蒙版。');
        if (!group.visible || !info.getBoolean(type('hasVectorMask')) || !info.getBoolean(type('vectorMaskEnabled')) ||
            info.getDouble(type('vectorMaskFeather')) || info.getInteger(type('vectorMaskDensity')) !== 255 ||
            (info.hasKey(type('layerEffects')) && info.getBoolean(type('layerFXVisible')))) return;
        var rect = coveringRectangle(group);
        if (!rect || !bounded(group)) return;
        var locked = group.allLocked;
        if (locked) group.allLocked = false;
        try {
            doc.activeLayer = group;
            setVectorMask(group, false);
            var b = group.bounds, left = b[0].as('px'), top = b[1].as('px'), right = b[2].as('px'), bottom = b[3].as('px');
            var ex = doc.width.as('px') / 16777216, ey = doc.height.as('px') / 16777216;
            if (right > left && bottom > top && left >= rect[0]-ex && top >= rect[1]-ey && right <= rect[2]+ex && bottom <= rect[3]+ey) {
                var ref = new ActionReference(), cmd = new ActionDescriptor();
                ref.putEnumerated(type('path'), type('path'), type('vectorMask'));
                cmd.putReference(type('null'), ref);
                executeAction(type('delete'), cmd, DialogModes.NO);
            } else setVectorMask(group, true);
        } finally { if (locked) group.allLocked = true; }
    }
    function isLayerClipping(layer) {
        if (layer.typename === 'LayerSet') {
            var info = layerInfo(layer);
            return info.hasKey(type('group')) && info.getBoolean(type('group'));
        }
        return !layer.isBackgroundLayer && layer.grouped;
    }
    function canMigrateStyles(info) {
        var effects = type('layerEffects'), visible = type('layerFXVisible');
        if (!info.hasKey(effects) || (info.hasKey(visible) && !info.getBoolean(visible))) return true;
        var fx = info.getObjectValue(effects), enabled = type('enabled'), paint = type('paintType'), seen = {};
        function canMigrate(style, kind) {
            if (!style.hasKey(enabled) || !style.getBoolean(enabled)) return true;
            if (seen[kind] || (kind !== 'dropShadow' && kind !== 'innerShadow' && kind !== 'solidFill' && kind !== 'frameFX')) return false;
            seen[kind] = true;
            return kind !== 'frameFX' || (style.hasKey(paint) && style.getEnumerationValue(paint) === type('solidColor'));
        }
        for (var i = 0; i < fx.count; i++) {
            var key = fx.getKey(i), valueType = fx.getType(key);
            var kind = typeIDToStringID(key).replace(/Multi$/, '');
            if (valueType === DescValueType.OBJECTTYPE && !canMigrate(fx.getObjectValue(key), kind)) return false;
            if (valueType === DescValueType.LISTTYPE) {
                var list = fx.getList(key);
                for (var j = 0; j < list.count; j++) if (!canMigrate(list.getObjectValue(j), kind)) return false;
            }
        }
        return true;
    }

    function canConvertCompound(layer, info, parts, clippedAbove) {
        if (layer.kind !== LayerKind.SOLIDFILL || clippedAbove ||
            (info.hasKey(type('group')) && info.getBoolean(type('group')))) return false;
        if ((info.hasKey(type('hasUserMask')) && info.getBoolean(type('hasUserMask'))) ||
            !canMigrateStyles(info) ||
            (info.hasKey(type('vectorMaskFeather')) && info.getDouble(type('vectorMaskFeather')) > 0) ||
            (info.hasKey(type('vectorMaskDensity')) && info.getInteger(type('vectorMaskDensity')) !== 255)) return false;
        var fillEnabled = true, strokeEnabled = false;
        if (info.hasKey(type('AGMStrokeStyleInfo'))) {
            var stroke = info.getObjectValue(type('AGMStrokeStyleInfo'));
            if (stroke.hasKey(type('fillEnabled'))) fillEnabled = stroke.getBoolean(type('fillEnabled'));
            if (stroke.hasKey(type('strokeEnabled'))) strokeEnabled = stroke.getBoolean(type('strokeEnabled'));
            if (strokeEnabled) {
                if (!stroke.hasKey(type('strokeStyleContent')) ||
                    stroke.getObjectType(type('strokeStyleContent')) !== type('solidColorLayer')) return false;
                if (stroke.hasKey(type('strokeStyleLineDashSet')) &&
                    stroke.getList(type('strokeStyleLineDashSet')).count > 0) return false;
                if (!stroke.hasKey(type('strokeStyleBlendMode')) ||
                    stroke.getEnumerationValue(type('strokeStyleBlendMode')) !== type('normal')) return false;
                if (!stroke.hasKey(type('strokeStyleLineWidth'))) return false;
                var widthUnit = stroke.getUnitDoubleType(type('strokeStyleLineWidth'));
                if ((widthUnit !== type('pixelsUnit') && widthUnit !== type('pointsUnit')) ||
                    !(stroke.getUnitDoubleValue(type('strokeStyleLineWidth')) > 0)) return false;
            }
        }
        if (!fillEnabled && !strokeEnabled) return false;
        if (!parts || !parts.count) return false;
        for (var i = 0; i < parts.count; i++) {
            var part = parts.getObjectValue(i);
            if (part.hasKey(type('shapeOperation'))) {
                var op = part.getEnumerationValue(type('shapeOperation'));
                if (op !== type('add') && op !== type('subtract') &&
                    op !== type('interfaceIconFrameDimmed') && op !== type('xor')) return false;
                if (i === 0 && op !== type('add') && op !== type('xor')) return false;
            }
            var list = part.getList(type('subpathListKey'));
            if (!list.count) return false;
            if (parts.count > 1 && list.count > 1 &&
                part.hasKey(type('windingFill')) && part.getBoolean(type('windingFill'))) return false;
            for (var j = 0; j < list.count; j++) {
                var sub = list.getObjectValue(j);
                if (!sub.getBoolean(type('closedSubpath')) || sub.getList(type('points')).count < 2) return false;
            }
        }
        return true;
    }
    function prepareLayers(doc, parent, canReadMasks, visible, convertShapes) {
        var separateFill = [BlendMode.COLORBURN, BlendMode.LINEARBURN, BlendMode.COLORDODGE, BlendMode.LINEARDODGE,
            BlendMode.VIVIDLIGHT, BlendMode.LINEARLIGHT, BlendMode.HARDMIX, BlendMode.DIFFERENCE];
        for (var i = 0; i < parent.layers.length; i++) {
            var layer = parent.layers[i];
            if (layer.typename === 'LayerSet') {
                prepareGroup(doc, layer, canReadMasks);
                prepareLayers(doc, layer, canReadMasks, visible && layer.visible, convertShapes);
                continue;
            }
            if (!visible || !layer.visible) continue;
            if (layer.kind !== LayerKind.SOLIDFILL && layer.kind !== LayerKind.GRADIENTFILL && layer.kind !== LayerKind.PATTERNFILL) continue;
            var info = layerInfo(layer);
            if (!info.getBoolean(type('hasVectorMask')) || (info.hasKey(type('vectorMaskEnabled')) && !info.getBoolean(type('vectorMaskEnabled')))) continue;
            var changed = layer.fillOpacity !== 100, blend = layer.blendMode;
            var hasStyles = info.hasKey(type('layerEffects'));
            var parts = !changed || (convertShapes && hasStyles) ? pathParts(layer) : null;
            var isCompound = false;
            if (parts) {
                for (var p = 0; p < parts.count; p++) {
                    if (parts.getObjectValue(p).getList(type('subpathListKey')).count > 1) { isCompound = true; break; }
                }
            }
            if (!changed && !isCompound) continue;
            if (parts && convertShapes &&
                canConvertCompound(layer, info, parts, i > 0 && isLayerClipping(parent.layers[i - 1]))) continue;
            var preserve = false;
            for (var j = 0; changed && j < separateFill.length; j++) if (blend === separateFill[j]) preserve = true;
            if (preserve) continue;
            // Isolating a shape in a Smart Object loses its original backdrop.
            if (changed && /"(?:blendRange|channelRestrictions|knockout|blendInterior|blendClipped|transparencyShapesLayer)"\s*:/.test(
                layerProperty(layer.id, 'json').getString(type('json')))) continue;
            var locked = layer.allLocked;
            if (locked) layer.allLocked = false;
            if (changed) {
                var name = layer.name, opacity = layer.opacity;
                doc.activeLayer = layer;
                layer.opacity = 100;
                layer.blendMode = BlendMode.NORMAL;
                executeAction(type('newPlacedLayer'), undefined, DialogModes.NO);
                layer = doc.activeLayer;
                layer.rasterize(RasterizeType.ENTIRELAYER);
                layer.name = name; layer.opacity = opacity; layer.blendMode = blend;
            } else layer.rasterize(RasterizeType.SHAPE);
            if (locked) layer.allLocked = true;
        }
    }
    function stage(documentId, flags, filename, layered, canReadMasks, convertShapes) {
        var doc = active(documentId), dialogs = app.displayDialogs, copy;
        try {
            app.displayDialogs = DialogModes.NO;
            copy = doc.duplicate('F2A');
            isolate(copy, flags, null);
            if (layered) prepareLayers(copy, copy, canReadMasks, true, !!convertShapes);
            var options = new PhotoshopSaveOptions();
            options.layers = true; options.embedColorProfile = true; options.maximizeCompatibility = true;
            copy.saveAs(new File(filename), options, true, Extension.LOWERCASE);
        } finally {
            try { if (copy) copy.close(SaveOptions.DONOTSAVECHANGES); }
            finally { app.displayDialogs = dialogs; }
        }
        return true;
    }
    var pendingRenameJob = null;
    function setLayerLockById(id, locked) {
        var cmd = new ActionDescriptor(), ref = new ActionReference(), locking = new ActionDescriptor();
        ref.putIdentifier(type('layer'), id);
        cmd.putReference(type('null'), ref);
        locking.putBoolean(type('protectAll'), !!locked);
        cmd.putObject(type('layerLocking'), type('layerLocking'), locking);
        executeAction(type('applyLocking'), cmd, DialogModes.NO);
    }
    function setLayerNameById(id, name) {
        var cmd = new ActionDescriptor(), ref = new ActionReference(), value = new ActionDescriptor();
        ref.putIdentifier(type('layer'), id);
        cmd.putReference(type('null'), ref);
        value.putString(type('name'), String(name));
        cmd.putObject(type('to'), type('layer'), value);
        executeAction(type('set'), cmd, DialogModes.NO);
    }
    function enumKey(desc, key) {
        if (!desc.hasKey(type(key))) return '';
        var id = desc.getEnumerationValue(type(key));
        return typeIDToStringID(id) || typeIDToCharID(id) || '';
    }
    function blendTree(documentId) {
        active(documentId);
        var count = activeProperty('numberOfLayers').getInteger(type('numberOfLayers'));
        var hasBg = false;
        try { hasBg = activeProperty('hasBackgroundLayer').getBoolean(type('hasBackgroundLayer')); } catch (e) {}
        var start = hasBg ? 0 : 1;
        var root = {layers: []}, parents = [root];
        for (var i = count; i >= start; i--) {
            var ref = new ActionReference();
            ref.putIndex(type('layer'), i);
            var desc = executeActionGet(ref);
            var section = enumKey(desc, 'layerSection') || 'layerSectionContent';
            if (section === 'layerSectionEnd') {
                if (parents.length > 1) parents.pop();
                continue;
            }
            var mode = enumKey(desc, 'mode') || 'normal';
            var locked = false;
            if (desc.hasKey(type('layerLocking'))) {
                var lockDesc = desc.getObjectValue(type('layerLocking'));
                if (lockDesc.hasKey(type('protectAll'))) locked = lockDesc.getBoolean(type('protectAll'));
            }
            var isBg = desc.hasKey(type('background')) && desc.getBoolean(type('background'));
            var item = {
                id: desc.getInteger(type('layerID')),
                name: desc.getString(type('name')),
                blendMode: mode,
                isBackgroundLayer: isBg,
                allLocked: locked
            };
            parents[parents.length - 1].layers.push(item);
            if (section === 'layerSectionStart') {
                item.kind = 'group';
                item.layers = [];
                parents.push(item);
            }
        }
        return root;
    }
    function runPendingRenames() {
        var job = pendingRenameJob;
        if (!job) return;
        var unlocked = [];
        try {
            var i;
            for (i = 0; i < job.unlockIds.length; i++) {
                setLayerLockById(job.unlockIds[i], false);
                unlocked.push(job.unlockIds[i]);
            }
            for (i = 0; i < job.renames.length; i++) {
                setLayerNameById(job.renames[i].id, job.renames[i].name);
            }
        } catch (e) {
            job.error = e;
        } finally {
            for (var r = unlocked.length - 1; r >= 0; r--) {
                try { setLayerLockById(unlocked[r], true); } catch (e2) {}
            }
        }
    }
    function applyBlendRenames(documentId, renames, unlockIds, historyName) {
        var doc = active(documentId);
        if (!renames || !renames.length) return 0;
        var dialogs = app.displayDialogs;
        pendingRenameJob = {renames: renames, unlockIds: unlockIds || [], error: null};
        try {
            app.displayDialogs = DialogModes.NO;
            doc.suspendHistory(historyName || '标注叠加模式', 'F2AClassicPS._runPendingRenames()');
            if (pendingRenameJob.error) throw pendingRenameJob.error;
            return renames.length;
        } finally {
            pendingRenameJob = null;
            app.displayDialogs = dialogs;
        }
    }
    return {
        selection: reply(selection),
        tree: reply(tree),
        stage: reply(stage),
        blendTree: reply(blendTree),
        applyBlendRenames: reply(applyBlendRenames),
        _runPendingRenames: runPendingRenames
    };
})();
