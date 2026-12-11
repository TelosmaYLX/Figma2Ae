/* Replace eligible native PSD footage layers with editable AE shape layers. */
var F2APhotoshopShapes = (function () {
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
