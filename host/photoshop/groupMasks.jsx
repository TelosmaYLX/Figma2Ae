var F2APhotoshopGroupMasks = (function () {
    function attach(comp, group, carrier, flags) {
        var matte = comp.layers.add(carrier.source);
        matte.moveBefore(group);
        matte.name = group.name + ' 蒙版';
        matte.source.name = matte.name;
        matte.position.setValue(carrier.position.value);
        matte.startTime = group.startTime;
        matte.inPoint = group.inPoint;
        matte.outPoint = group.outPoint;
        if (flags.charAt(1) === '0') matte.opacity.setValue(0);
        if (flags.charAt(0) === 'l') matte.parent = group;
        if (typeof group.setTrackMatte === 'function') group.setTrackMatte(matte, TrackMatteType.ALPHA);
        else group.trackMatteType = TrackMatteType.ALPHA;
        matte.enabled = false;
        carrier.remove();
    }

    function restoreComp(comp, pattern, limit) {
        var count = 0;
        for (var i = limit; i >= 1; i--) {
            var group = comp.layer(i), source = group.source;
            if (!(source instanceof CompItem)) continue;
            count += restoreComp(source, pattern, source.numLayers);
            for (var j = 1; j <= source.numLayers; j++) {
                var carrier = source.layer(j), match = pattern.exec(carrier.name);
                if (!match || !(carrier.source instanceof FootageItem)) continue;
                attach(comp, group, carrier, match[1]);
                count++;
                break;
            }
        }
        return count;
    }

    function restore(comp, tag, limit) {
        if (restoreComp(comp, new RegExp('^' + tag + '_[0-9]+_([lu][01])$'), limit) !== Number(tag.split('_')[2])) {
            throw Error('AE 未能还原全部 Photoshop 组蒙版。');
        }
    }

    return {restore: restore};
})();
