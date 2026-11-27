import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

NS = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
W = '{%s}' % NS['w']
ENTRY_HEADING = re.compile(r'^\s*\d+(?:\.\d+)+\s+.+')
TOP_LEVEL_HEADING = re.compile(r'^\s*\d+\.\s+.+')


def paragraph_data(paragraph):
    segments = []
    for node in paragraph.iter():
        if node.tag == W + 't':
            text = node.text or ''
            if text:
                if segments and 'text' in segments[-1]:
                    segments[-1]['text'] += text
                else:
                    segments.append({'text': text})
        elif node.tag == W + 'tab':
            if segments and 'text' in segments[-1]:
                segments[-1]['text'] += '\t'
            else:
                segments.append({'text': '\t'})
        elif node.tag == W + 'br':
            if segments and 'text' in segments[-1]:
                segments[-1]['text'] += '\n'
            else:
                segments.append({'text': '\n'})
        elif node.tag == W + 'footnoteReference':
            note_id = node.attrib.get(W + 'id')
            if note_id and not note_id.startswith('-') and note_id != '0':
                segments.append({'footnoteId': note_id})

    text = ''.join(segment.get('text', '') for segment in segments).strip()
    if not text and not any('footnoteId' in segment for segment in segments):
        return None
    style_node = paragraph.find('./w:pPr/w:pStyle', NS)
    style = style_node.attrib.get(W + 'val', '') if style_node is not None else ''
    return {
        'text': text,
        'segments': segments,
        'footnoteIds': list(dict.fromkeys(segment['footnoteId'] for segment in segments if 'footnoteId' in segment)),
        'style': style
    }


def parse_footnotes(root):
    notes = {}
    if root is None:
        return notes
    for note in root.findall('./w:footnote', NS):
        note_id = note.attrib.get(W + 'id', '')
        if not note_id or note_id.startswith('-') or note_id == '0':
            continue
        paragraphs = []
        for paragraph in note.findall('./w:p', NS):
            value = ''.join(node.text or '' for node in paragraph.findall('.//w:t', NS)).strip()
            if value:
                paragraphs.append(value)
        if paragraphs:
            notes[note_id] = '\n'.join(paragraphs)
    return notes


def parse(path):
    with zipfile.ZipFile(path) as archive:
        document = ET.fromstring(archive.read('word/document.xml'))
        footnotes = parse_footnotes(ET.fromstring(archive.read('word/footnotes.xml')) if 'word/footnotes.xml' in archive.namelist() else None)

    body = document.find('.//w:body', NS)
    children = list(body) if body is not None else []
    paragraphs = []
    for child in children:
        for paragraph in child.findall('.//w:p', NS) if not child.tag.endswith('}p') else [child]:
            data = paragraph_data(paragraph)
            if data:
                paragraphs.append(data)

    title = ''
    groups = []
    current = None
    for paragraph in paragraphs:
        value = paragraph['text'].strip()
        if not title:
            title = value
            continue
        if ENTRY_HEADING.match(value):
            current = {'heading': value, 'paragraphs': []}
            groups.append(current)
            continue
        if TOP_LEVEL_HEADING.match(value):
            current = None
            continue
        if current is not None:
            current['paragraphs'].append(paragraph)

    if not groups:
        groups = [{'heading': title or 'Katalogeintrag', 'paragraphs': paragraphs[1:]}]
    groups = [group for group in groups if group['paragraphs']]
    used_ids = {note_id for group in groups for paragraph in group['paragraphs'] for note_id in paragraph['footnoteIds']}
    return {
        'siteTitle': title,
        'groups': groups,
        'footnotes': {note_id: footnotes[note_id] for note_id in used_ids if note_id in footnotes}
    }


if __name__ == '__main__':
    print(json.dumps(parse(sys.argv[1]), ensure_ascii=False))
