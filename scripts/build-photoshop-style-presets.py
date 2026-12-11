"""Build presets that activate one native AE layer style without opening a viewer."""
from io import BytesIO
from pathlib import Path

import py_aep
from py_aep.binary.chunk import Chunk, read_chunks, write_chunk
from py_aep.binary.registry import CHUNK_TYPES


def read_preset(template):
    data = template.read_bytes()
    return read_chunks(BytesIO(data), 8 + int.from_bytes(data[4:8], 'big'))


def write_preset(file, chunks):
    with file.open('wb') as output:
        for chunk in chunks:
            write_chunk(output, chunk)


def main():
    host = Path(__file__).resolve().parent.parent / 'host'
    CHUNK_TYPES['head'] = Chunk  # The FFX header is shorter than the AEP variant.
    blend_preset = read_preset(host / 'figma/stroke-template.ffx')
    blend_root = blend_preset[0].chunks[1].chunks[4]
    # Keep the root group, its Blending Options, and the group end marker.
    blend_root.chunks = blend_root.chunks[:4] + blend_root.chunks[-1:]
    write_preset(host / 'photoshop/blend-options.ffx', blend_preset)

    template = host / 'figma/innershadow-template.ffx'
    project = py_aep.new('16.0x0').project
    shape = project.root_folder.add_comp('Styles', 160, 120, 1, 1, 30).add_shape()
    styles = shape['ADBE Layer Styles']
    for kind, label in [
        ('dropShadow', 'Drop Shadow'),
        ('solidFill', 'Color Overlay'),
        ('frameFX', 'Stroke'),
    ]:
        match_name = kind + '/enabled'
        chunks = read_preset(template)
        envelope = chunks[0].chunks[1].chunks
        target_path, name, style_group = envelope[1], envelope[2], envelope[4]
        target_path.chunks[-1].chunks[-1].value = match_name
        name.chunks[0].value = label
        style = styles[match_name]
        # The AEP layer starts with placeholders whose values are not stored.
        for prop in style:
            prop.value = prop.value
        style._tdsb.enabled = True
        style._tdsb.hidden = False
        style._tdsb.synthetic = False
        style_group.chunks = style._tdgp.chunks
        write_preset(host / 'photoshop' / (kind + '.ffx'), chunks)


if __name__ == '__main__':
    main()
