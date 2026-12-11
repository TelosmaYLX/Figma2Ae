/* Replace eligible native PSD footage layers with editable AE shape layers. */
var F2APhotoshopShapes = (function () {
    var scriptFile = typeof __F2A_SCRIPT_FILE !== 'undefined' && __F2A_SCRIPT_FILE ?
        new File(File.encode(__F2A_SCRIPT_FILE)) : new File($.fileName);
    var blendOptions = 'ADBE Blend Options Group';
    var advancedBlend = 'ADBE Adv Blend Group';
    var fillOpacity = 'ADBE Layer Fill Opacity2';

    function restoreStyles(comp, original, shape, node) {
        var nativeStyles = original.property('ADBE Layer Styles'), values = [];
        for (var i = 0; i < node.styles.length; i++) {
            var kind = node.styles[i], style = nativeStyles.property(kind + '/enabled');
            if (!nativeStyles.enabled || !style || !style.enabled || !style.canSetEnabled) {
                throw Error('Missing editable Photoshop layer style: ' + kind);
            }
            var controls = {};
            for (var p = 1; p <= style.numProperties; p++) {
                var property = style.property(p);
                controls[property.matchName] = property.value;
            }
            if (controls[kind + '/useGlobalAngle']) {
                // The destination composition can have a different global light angle.
                controls[kind + '/useGlobalAngle'] = 0;
                controls[kind + '/localLightingAngle'] = nativeStyles(blendOptions)('ADBE Global Angle2').value;
            }
            values.push(controls);
        }
        var advanced = nativeStyles(blendOptions)(advancedBlend);
        var blendPropertyNames = ['ADBE R Channel Blend', 'ADBE G Channel Blend', 'ADBE B Channel Blend', 'ADBE Blend Interior'];
        var blendValues = [];
        for (var b = 0; b < blendPropertyNames.length; b++) blendValues.push(advanced(blendPropertyNames[b]).value);

        // AE exposes inactive styles as read-only placeholders. A preset activates the
        // requested style on the selected layer without changing the visible composition.
        var selected = comp.selectedLayers;
        for (var s = 0; s < selected.length; s++) selected[s].selected = false;
        shape.selected = true;
        try {
            var directory = scriptFile.parent.fsName.replace(/\\/g, '/');
            shape.applyPreset(new File(File.encode(directory + '/blend-options.ffx')));
            for (var k = 0; k < node.styles.length; k++) {
                var name = node.styles[k];
                var file = name === 'innerShadow' ? '../figma/innershadow-template.ffx' : name + '.ffx';
                var preset = new File(File.encode(directory + '/' + file));
                shape.applyPreset(preset);
                var applied = shape.property('ADBE Layer Styles').property(name + '/enabled');
                if (!applied || !applied.enabled || !applied.canSetEnabled) throw Error('Could not apply layer style: ' + name);
                for (var matchName in values[k]) if (values[k].hasOwnProperty(matchName)) {
                    applied.property(matchName).setValue(values[k][matchName]);
                }
            }
            var target = shape.property('ADBE Layer Styles')(blendOptions)(advancedBlend);
            target(fillOpacity).setValue(node.styleFillOpacity * 100);
            for (var a = 0; a < blendPropertyNames.length; a++) target(blendPropertyNames[a]).setValue(blendValues[a]);
        } finally {
            shape.selected = false;
            for (var r = 0; r < selected.length; r++) selected[r].selected = true;
        }
    }

    function replace(comp, index, node, position) {
        var original = comp.layer(index), source = original.source;
        if (!(source instanceof FootageItem) || original.locked || original.parent ||
            original.hasTrackMatte || original.isTrackMatte) return false;
        var style = node.shape;
        for (var s = 0; s < style.subpaths.length; s++) {
            var verts = style.subpaths[s].verts;
            for (var i = 0; i < verts.length; i++) verts[i] = [verts[i][0] - position[0], verts[i][1] - position[1]];
        }
        var originalOpacity = original.property('ADBE Transform Group').property('ADBE Opacity').value;
        var shape = comp.layers.addShape();
        try {
            original = comp.layer(index + (shape.index <= index ? 1 : 0));
            var transform = shape.property('ADBE Transform Group');
            transform.property('ADBE Position').setValue(position);
            transform.property('ADBE Opacity').setValue(originalOpacity);
            AEShapeBuilder.addShapeGroup(shape.property('ADBE Root Vectors Group'), style, node.name);
            if (node.styles) restoreStyles(comp, original, shape, node);
            shape.startTime = original.startTime;
            shape.inPoint = original.inPoint;
            shape.outPoint = original.outPoint;
            shape.blendingMode = original.blendingMode;
            shape.label = original.label;
            shape.enabled = original.enabled;
            shape.name = node.name;
            shape.moveBefore(original);
            comp.layer(shape.index + 1).remove();
        } catch (error) {
            shape.remove();
            return false;
        }
        if (!source.usedIn.length) {
            var folder = source.parentFolder;
            source.remove();
            if (!folder.numItems && folder.id !== app.project.rootFolder.id) folder.remove();
        }
        return true;
    }

    function convertComp(comp, layers, data, cropped) {
        if (comp.width !== data.width || comp.height !== data.height || comp.numLayers !== layers.length) return 0;
        for (var i = 1; i <= layers.length; i++) {
            if (comp.layer(i).name !== layers[i - 1].name) return 0;
        }
        var count = 0;
        var center = [data.width / 2, data.height / 2];
        for (var j = layers.length; j >= 1; j--) {
            var node = layers[j - 1];
            if (node.children) {
                var child = comp.layer(j).source;
                if (child instanceof CompItem) count += convertComp(child, node.children, data, cropped);
            } else if (node.shape && replace(comp, j, node, cropped ? node.center : center)) count++;
        }
        return count;
    }

    function convert(comp, dataPath, cropped) {
        var file = new File(dataPath);
        file.encoding = 'UTF-8';
        if (!file.open('r')) throw Error('无法读取 Photoshop 形状数据。');
        var json;
        try { json = file.read(); }
        finally { file.close(); }
        var data = eval('(' + json + ')'); // JSON written by the local bridge with escaped string values.
        return convertComp(comp, data.layers, data, cropped);
    }

    return {convert: convert};
})();
