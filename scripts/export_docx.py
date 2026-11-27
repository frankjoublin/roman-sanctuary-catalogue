import json
import sys
import zipfile
import xml.etree.ElementTree as ET


W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
CONTENT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types'
XML_NS = 'http://www.w3.org/XML/1998/namespace'

ET.register_namespace('w', W_NS)
ET.register_namespace('r', R_NS)
ET.register_namespace('', PKG_REL_NS)


def w(tag):
    return f'{{{W_NS}}}{tag}'


def add_text_run(paragraph, text, bold=False, size=None):
    run = ET.SubElement(paragraph, w('r'))
    properties = ET.SubElement(run, w('rPr'))
    if bold:
        ET.SubElement(properties, w('b'))
    if size:
        ET.SubElement(properties, w('sz'), {w('val'): str(size)})
    text_node = ET.SubElement(run, w('t'))
    text_node.set(f'{{{XML_NS}}}space', 'preserve')
    text_node.text = str(text or '')
    return run


def add_paragraph(parent, text='', style=None, bold=False, size=None):
    paragraph = ET.SubElement(parent, w('p'))
    if style:
        properties = ET.SubElement(paragraph, w('pPr'))
        ET.SubElement(properties, w('pStyle'), {w('val'): style})
    if text:
        add_text_run(paragraph, text, bold=bold, size=size)
    return paragraph


def add_abstract(parent, text):
    for index, line in enumerate(str(text or '').splitlines() or [str(text or '')]):
        paragraph = ET.SubElement(parent, w('p'))
        if index == 0:
            add_text_run(paragraph, 'Abstract: ', bold=True)
        add_text_run(paragraph, line)


def add_cell_text(paragraph, text, bold=False):
    lines = str(text or '').splitlines() or ['']
    for index, line in enumerate(lines):
        if index:
            ET.SubElement(ET.SubElement(paragraph, w('r')), w('br'))
        add_text_run(paragraph, line, bold=bold)


def add_table(parent, rows):
    widths = [2700, 4600, 1900]
    table = ET.SubElement(parent, w('tbl'))
    properties = ET.SubElement(table, w('tblPr'))
    ET.SubElement(properties, w('tblW'), {w('w'): str(sum(widths)), w('type'): 'dxa'})
    ET.SubElement(properties, w('tblLayout'), {w('type'): 'fixed'})
    borders = ET.SubElement(properties, w('tblBorders'))
    for edge in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'):
        ET.SubElement(borders, w(edge), {w('val'): 'single', w('sz'): '4', w('space'): '0', w('color'): 'CBD2DE'})
    margins = ET.SubElement(properties, w('tblCellMar'))
    for edge, value in (('top', 90), ('left', 110), ('bottom', 90), ('right', 110)):
        ET.SubElement(margins, w(edge), {w('w'): str(value), w('type'): 'dxa'})

    grid = ET.SubElement(table, w('tblGrid'))
    for width in widths:
        ET.SubElement(grid, w('gridCol'), {w('w'): str(width)})

    table_rows = [('Was', 'Bemerkungen', 'Seiten')] + rows
    for row_index, values in enumerate(table_rows):
        table_row = ET.SubElement(table, w('tr'))
        if row_index == 0:
            row_properties = ET.SubElement(table_row, w('trPr'))
            ET.SubElement(row_properties, w('tblHeader'))
        for value, width in zip(values, widths):
            cell = ET.SubElement(table_row, w('tc'))
            cell_properties = ET.SubElement(cell, w('tcPr'))
            ET.SubElement(cell_properties, w('tcW'), {w('w'): str(width), w('type'): 'dxa'})
            if row_index == 0:
                ET.SubElement(cell_properties, w('shd'), {w('fill'): 'EEF1F8', w('val'): 'clear'})
            paragraph = ET.SubElement(cell, w('p'))
            add_cell_text(paragraph, value, bold=(row_index == 0))


def build_document(colony, references):
    reference_by_id = {item.get('id'): item for item in references if item.get('id')}
    reference_by_short = {item.get('short'): item for item in references if item.get('short')}
    grouped = {}
    for excerpt in colony.get('Excerpts', []):
        reference = reference_by_id.get(excerpt.get('referenceId')) or reference_by_short.get(excerpt.get('source'))
        if reference:
            key = f"reference:{reference.get('id') or reference.get('short')}"
            short = str(reference.get('short') or excerpt.get('source') or 'Literaturangabe')
            citation = str(reference.get('citation') or short)
        else:
            source = str(excerpt.get('source') or 'Literaturangabe nicht verknüpft')
            key = f'source:{source}'
            short = source
            citation = source

        if key not in grouped:
            grouped[key] = {
                'short': short,
                'citation': citation,
                'abstract': str(reference.get('abstract') or '') if reference else '',
                'rows': []
            }
        was = excerpt.get('was')
        remarks = excerpt.get('bemerkungen')
        if was is None and remarks is None:
            legacy_text = str(excerpt.get('text') or '')
            if ' — ' in legacy_text:
                was, remarks = legacy_text.split(' — ', 1)
            else:
                was, remarks = legacy_text, ''
        grouped[key]['rows'].append([was or '', remarks or '', excerpt.get('pages') or ''])

    document = ET.Element(w('document'))
    body = ET.SubElement(document, w('body'))
    add_paragraph(body, str(colony.get('name') or 'Kolonie'), style='Title')

    if not grouped:
        add_paragraph(body, 'Keine Auszüge vorhanden.')
    else:
        for item in grouped.values():
            add_paragraph(body, item['short'], style='Heading2')
            add_paragraph(body, item['citation'])
            if item['abstract']:
                add_abstract(body, item['abstract'])
            add_table(body, item['rows'])
            add_paragraph(body)

    section = ET.SubElement(body, w('sectPr'))
    ET.SubElement(section, w('pgSz'), {w('w'): '11906', w('h'): '16838'})
    ET.SubElement(section, w('pgMar'), {
        w('top'): '1200', w('right'): '1100', w('bottom'): '1200', w('left'): '1100',
        w('header'): '600', w('footer'): '600', w('gutter'): '0'
    })
    return ET.tostring(document, encoding='utf-8', xml_declaration=True)


def styles_xml():
    styles = ET.Element(w('styles'))
    defaults = ET.SubElement(styles, w('docDefaults'))
    run_defaults = ET.SubElement(ET.SubElement(defaults, w('rPrDefault')), w('rPr'))
    ET.SubElement(run_defaults, w('rFonts'), {w('ascii'): 'Aptos', w('hAnsi'): 'Aptos', w('cs'): 'Aptos'})
    ET.SubElement(run_defaults, w('sz'), {w('val'): '20'})
    paragraph_defaults = ET.SubElement(ET.SubElement(defaults, w('pPrDefault')), w('pPr'))
    ET.SubElement(paragraph_defaults, w('spacing'), {w('after'): '100', w('line'): '260', w('lineRule'): 'auto'})

    normal = ET.SubElement(styles, w('style'), {w('type'): 'paragraph', w('default'): '1', w('styleId'): 'Normal'})
    ET.SubElement(normal, w('name'), {w('val'): 'Normal'})
    title = ET.SubElement(styles, w('style'), {w('type'): 'paragraph', w('styleId'): 'Title'})
    ET.SubElement(title, w('name'), {w('val'): 'Title'})
    title_paragraph = ET.SubElement(title, w('pPr'))
    ET.SubElement(title_paragraph, w('spacing'), {w('after'): '280'})
    title_run = ET.SubElement(title, w('rPr'))
    ET.SubElement(title_run, w('b'))
    ET.SubElement(title_run, w('sz'), {w('val'): '36'})

    heading = ET.SubElement(styles, w('style'), {w('type'): 'paragraph', w('styleId'): 'Heading2'})
    ET.SubElement(heading, w('name'), {w('val'): 'heading 2'})
    heading_paragraph = ET.SubElement(heading, w('pPr'))
    ET.SubElement(heading_paragraph, w('keepNext'))
    ET.SubElement(heading_paragraph, w('spacing'), {w('before'): '220', w('after'): '60'})
    heading_run = ET.SubElement(heading, w('rPr'))
    ET.SubElement(heading_run, w('b'))
    ET.SubElement(heading_run, w('sz'), {w('val'): '24'})
    return ET.tostring(styles, encoding='utf-8', xml_declaration=True)


def write_package(path, document_xml):
    content_types = ET.Element(f'{{{CONTENT_NS}}}Types')
    ET.SubElement(content_types, f'{{{CONTENT_NS}}}Default', {'Extension': 'rels', 'ContentType': 'application/vnd.openxmlformats-package.relationships+xml'})
    ET.SubElement(content_types, f'{{{CONTENT_NS}}}Default', {'Extension': 'xml', 'ContentType': 'application/xml'})
    ET.SubElement(content_types, f'{{{CONTENT_NS}}}Override', {'PartName': '/word/document.xml', 'ContentType': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'})
    ET.SubElement(content_types, f'{{{CONTENT_NS}}}Override', {'PartName': '/word/styles.xml', 'ContentType': 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml'})

    root_relationships = ET.Element(f'{{{PKG_REL_NS}}}Relationships')
    ET.SubElement(root_relationships, f'{{{PKG_REL_NS}}}Relationship', {
        'Id': 'rId1', 'Type': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument', 'Target': 'word/document.xml'
    })
    document_relationships = ET.Element(f'{{{PKG_REL_NS}}}Relationships')
    ET.SubElement(document_relationships, f'{{{PKG_REL_NS}}}Relationship', {
        'Id': 'rId1', 'Type': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles', 'Target': 'styles.xml'
    })

    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('[Content_Types].xml', ET.tostring(content_types, encoding='utf-8', xml_declaration=True))
        archive.writestr('_rels/.rels', ET.tostring(root_relationships, encoding='utf-8', xml_declaration=True))
        archive.writestr('word/document.xml', document_xml)
        archive.writestr('word/styles.xml', styles_xml())
        archive.writestr('word/_rels/document.xml.rels', ET.tostring(document_relationships, encoding='utf-8', xml_declaration=True))


if __name__ == '__main__':
    with open(sys.argv[1], 'r', encoding='utf-8') as source:
        data = json.load(source)
    write_package(sys.argv[2], build_document(data['colony'], data.get('references') or []))
