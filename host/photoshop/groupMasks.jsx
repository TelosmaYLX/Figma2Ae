/* Older PS panels send hidden footage containing Photoshop's rendered mask.
   Normalize its cropped placement to the group's canvas before distribution. */
var F2APhotoshopGroupMasks = (function () {
    function collect(root, tag, masks) {
        var pattern = new RegExp('^' + tag + '_[0-9]+_[lu]([01])$'), count = 0;
        function walk(comp, groupName) {
            for (var i = comp.numLayers; i >= 1; i--) {
                var layer = comp.layer(i);
                if (layer.source instanceof CompItem) { walk(layer.source, layer.name); continue; }
                var match = pattern.exec(layer.name);
                if (!match || !(layer.source instanceof FootageItem)) continue;
                var name = groupName + ' 蒙版';
                var source = app.project.items.addComp(name, comp.width, comp.height, comp.pixelAspect, comp.duration, comp.frameRate);
                source.parentFolder = comp.parentFolder;
                var mask = source.layers.add(layer.source);
                mask.position.setValue(layer.position.value);
                if (match[1] === '0') mask.opacity.setValue(0);
                layer.source.name = name;
                masks[comp.id] = source;
                if (layer.locked) layer.locked = false;
                layer.remove();
                count++;
            }
        }
        walk(root, root.name);
        if (count !== Number(tag.split('_')[2])) throw Error('AE 未能读取全部 Photoshop 组蒙版。');
    }

    return {collect: collect};
})();
