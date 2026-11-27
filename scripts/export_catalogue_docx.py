import json
import re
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


def add_run(paragraph, text, style=None, bold=False):
    run = ET.SubElement(paragraph, w('r'))
    if style or bold:
        properties = ET.SubElement(run, w('rPr'))
        if style:
            ET.SubElement(properties, w('rStyle'), {w('val'): style})
        if bold:
            ET.SubElement(properties, w('b'))
    for index, part in enumerate(str(text or '').split('\n')):
        if index:
            ET.SubElement(run, w('br'))
        if part:
            text_node = ET.SubElement(run, w('t'))
            text_node.set(f'{{{XML_NS}}}space', 'preserve')
            text_node.text = part
    return run


def add_paragraph(parent, text='', style=None, bold=False):
    paragraph = ET.SubElement(parent, w('p'))
    if style:
        properties = ET.SubElement(paragraph, w('pPr'))
        ET.SubElement(properties, w('pStyle'), {w('val'): style})
    if text:
        add_run(paragraph, text, bold=bold)
    return paragraph


def append_footnote_reference(paragraph, footnote_id):
    run = ET.SubElement(paragraph, w('r'))
    properties = ET.SubElement(run, w('rPr'))
    ET.SubElement(properties, w('rStyle'), {w('val'): 'FootnoteReference'})
    ET.SubElement(run, w('footnoteReference'), {w('id'): str(footnote_id)})


def build_footnotes(records):
    footnotes = ET.Element(w('footnotes'))
    separator = ET.SubElement(footnotes, w('footnote'), {w('type'): 'separator', w('id'): '-1'})
    ET.SubElement(ET.SubElement(separator, w('p')), w('r'))
    ET.SubElement(separator.find('./w:p', {'w': W_NS}).find('./w:r', {'w': W_NS}), w('separator'))
    continuation = ET.SubElement(footnotes, w('footnote'), {w('type'): 'continuationSeparator', w('id'): '0'})
    ET.SubElement(ET.SubElement(continuation, w('p')), w('r'))
    ET.SubElement(continuation.find('./w:p', {'w': W_NS}).find('./w:r', {'w': W_NS}), w('continuationSeparator'))
    for record in records:
        footnote = ET.SubElement(footnotes, w('footnote'), {w('type'): 'normal', w('id'): str(record['id'])})
        paragraph = add_paragraph(footnote, style='FootnoteText')
        run = ET.SubElement(paragraph, w('r'))
        properties = ET.SubElement(run, w('rPr'))
        ET.SubElement(properties, w('rStyle'), {w('val'): 'FootnoteReference'})
        ET.SubElement(run, w('footnoteRef'))
        add_run(paragraph, ' ' + record['text'])
    return ET.tostring(footnotes, encoding='utf-8', xml_declaration=True)


def page_text(value):
    value = str(value or '').strip()
    value = re.sub(r'^(?:S\.?|p\.?|pp\.?)\s*', '', value, flags=re.IGNORECASE)
    return value.strip()


def footnote_text(reference, excerpts, references_by_id):
    if reference.get('footnoteText') and not reference.get('excerptId'):
        return str(reference['footnoteText']).strip()
    excerpt = excerpts.get(reference.get('excerptId'))
    if not excerpt:
        return str(reference.get('footnoteText') or 'Literaturangabe nicht zugeordnet.').strip()
    bibliographic = references_by_id.get(excerpt.get('referenceId')) or {}
    short = str(bibliographic.get('short') or excerpt.get('source') or reference.get('short') or 'Literaturangabe').strip()
    pages = page_text(excerpt.get('pages') or reference.get('pages'))
    citation = f'{short}, {pages}' if pages else short
    return citation.rstrip('. ') + '.'


def smart_space(previous_text, next_text):
    if not previous_text or not next_text:
        return ''
    if previous_text[-1].isspace() or next_text[0].isspace():
        return ''
    if next_text[0] in ',.;:!?)]}»”’%' or previous_text[-1] in '([{«“‘/':
        return ''
    return ' '


def build_document(colony, entries, excerpts, references):
    excerpts_by_id = {str(item.get('id')): item for item in excerpts if item.get('id')}
    references_by_id = {str(item.get('id')): item for item in references if item.get('id')}
    document = ET.Element(w('document'))
    body = ET.SubElement(document, w('body'))
    add_paragraph(body, str(colony.get('name') or 'Kolonie'), style='Title')
    footnote_records = []
    next_footnote_id = 1

    for entry in entries:
        add_paragraph(body, str(entry.get('sanctuaryName') or 'Heiligtum'), style='Heading1')
        for section in entry.get('document', {}).get('sections', []):
            heading = str(section.get('heading') or '').strip()
            if heading:
                add_paragraph(body, heading, style='Heading2')
            paragraph = None
            current_text = ''

            def flush_paragraph():
                nonlocal paragraph, current_text
                if paragraph is not None:
                    paragraph = None
                    current_text = ''

            def ensure_paragraph():
                nonlocal paragraph
                if paragraph is None:
                    paragraph = ET.SubElement(body, w('p'))
                return paragraph

            for block in section.get('blocks', []):
                text = str(block.get('text') or '')
                block_references = block.get('references') or []
                if not text.strip() and not block_references:
                    flush_paragraph()
                    continue
                if section.get('layout') == 'dating' and block.get('kind') == 'date-end' and current_text:
                    add_run(ensure_paragraph(), ' – ')
                    current_text += ' – '
                elif block.get('label') and block.get('kind') != 'date-start' and block.get('kind') != 'date-end':
                    label = str(block.get('label')).strip()
                    if label and text:
                        label = label if label.endswith(':') else label + ':'
                        separator = smart_space(current_text, label)
                        if separator:
                            add_run(ensure_paragraph(), separator)
                            current_text += separator
                        add_run(ensure_paragraph(), label + ' ')
                        current_text += label + ' '
                if text:
                    separator = smart_space(current_text, text)
                    if separator:
                        add_run(ensure_paragraph(), separator)
                        current_text += separator
                    add_run(ensure_paragraph(), text)
                    current_text += text
                for reference in block_references:
                    record = {'id': next_footnote_id, 'text': footnote_text(reference, excerpts_by_id, references_by_id)}
                    footnote_records.append(record)
                    append_footnote_reference(ensure_paragraph(), next_footnote_id)
                    next_footnote_id += 1
            flush_paragraph()
        add_paragraph(body)

    section = ET.SubElement(body, w('sectPr'))
    ET.SubElement(section, w('pgSz'), {w('w'): '11906', w('h'): '16838'})
    ET.SubElement(section, w('pgMar'), {
        w('top'): '1200', w('right'): '1100', w('bottom'): '1200', w('left'): '1100',
        w('header'): '600', w('footer'): '600', w('gutter'): '0'
    })
    return ET.tostring(document, encoding='utf-8', xml_declaration=True), build_footnotes(footnote_records)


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
    title_props = ET.SubElement(title, w('rPr'))
    ET.SubElement(title_props, w('b'))
    ET.SubElement(title_props, w('sz'), {w('val'): '36'})
    for style_id, label, size, before, after in [
        ('Heading1', 'heading 1', '30', '260', '100'),
        ('Heading2', 'heading 2', '24', '180', '60')
    ]:
        heading = ET.SubElement(styles, w('style'), {w('type'): 'paragraph', w('styleId'): style_id})
        ET.SubElement(heading, w('name'), {w('val'): label})
        props = ET.SubElement(heading, w('pPr'))
        ET.SubElement(props, w('keepNext'))
        ET.SubElement(props, w('spacing'), {w('before'): before, w('after'): after})
        run_props = ET.SubElement(heading, w('rPr'))
        ET.SubElement(run_props, w('b'))
        ET.SubElement(run_props, w('sz'), {w('val'): size})

    footnote_style = ET.SubElement(styles, w('style'), {w('type'): 'paragraph', w('styleId'): 'FootnoteText'})
    ET.SubElement(footnote_style, w('name'), {w('val'): 'footnote text'})
    footnote_props = ET.SubElement(footnote_style, w('pPr'))
    ET.SubElement(footnote_props, w('spacing'), {w('after'): '40'})
    footnote_run_props = ET.SubElement(footnote_style, w('rPr'))
    ET.SubElement(footnote_run_props, w('sz'), {w('val'): '18'})
    reference_style = ET.SubElement(styles, w('style'), {w('type'): 'character', w('styleId'): 'FootnoteReference'})
    ET.SubElement(reference_style, w('name'), {w('val'): 'footnote reference'})
    reference_props = ET.SubElement(reference_style, w('rPr'))
    ET.SubElement(reference_props, w('vertAlign'), {w('val'): 'superscript'})
    ET.SubElement(reference_props, w('sz'), {w('val'): '16'})
    return ET.tostring(styles, encoding='utf-8', xml_declaration=True)


def write_package(path, document_xml, footnotes_xml):
    content_types = ET.Element(f'{{{CONTENT_NS}}}Types')
    ET.SubElement(content_types, f'{{{CONTENT_NS}}}Default', {'Extension': 'rels', 'ContentType': 'application/vnd.openxmlformats-package.relationships+xml'})
    ET.SubElement(content_types, f'{{{CONTENT_NS}}}Default', {'Extension': 'xml', 'ContentType': 'application/xml'})
    ET.SubElement(content_types, f'{{{CONTENT_NS}}}Override', {'PartName': '/word/document.xml', 'ContentType': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'})
    ET.SubElement(content_types, f'{{{CONTENT_NS}}}Override', {'PartName': '/word/styles.xml', 'ContentType': 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml'})
    ET.SubElement(content_types, f'{{{CONTENT_NS}}}Override', {'PartName': '/word/footnotes.xml', 'ContentType': 'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml'})

    root_relationships = ET.Element(f'{{{PKG_REL_NS}}}Relationships')
    ET.SubElement(root_relationships, f'{{{PKG_REL_NS}}}Relationship', {
        'Id': 'rId1', 'Type': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument', 'Target': 'word/document.xml'
    })
    document_relationships = ET.Element(f'{{{PKG_REL_NS}}}Relationships')
    ET.SubElement(document_relationships, f'{{{PKG_REL_NS}}}Relationship', {
        'Id': 'rId1', 'Type': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles', 'Target': 'styles.xml'
    })
    ET.SubElement(document_relationships, f'{{{PKG_REL_NS}}}Relationship', {
        'Id': 'rId2', 'Type': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes', 'Target': 'footnotes.xml'
    })

    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('[Content_Types].xml', ET.tostring(content_types, encoding='utf-8', xml_declaration=True))
        archive.writestr('_rels/.rels', ET.tostring(root_relationships, encoding='utf-8', xml_declaration=True))
        archive.writestr('word/document.xml', document_xml)
        archive.writestr('word/styles.xml', styles_xml())
        archive.writestr('word/footnotes.xml', footnotes_xml)
        archive.writestr('word/_rels/document.xml.rels', ET.tostring(document_relationships, encoding='utf-8', xml_declaration=True))


if __name__ == '__main__':
    with open(sys.argv[1], 'r', encoding='utf-8') as source:
        data = json.load(source)
    document_xml, footnotes_xml = build_document(data['colony'], data.get('entries') or [], data.get('excerpts') or [], data.get('references') or [])
    write_package(sys.argv[2], document_xml, footnotes_xml)
