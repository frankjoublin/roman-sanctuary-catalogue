import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

NS = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}


def text_of(element):
    paragraphs = []
    for paragraph in element.findall('.//w:p', NS):
        value = ''.join(node.text or '' for node in paragraph.findall('.//w:t', NS)).strip()
        if value:
            paragraphs.append(value)
    if not paragraphs:
        return ''.join(node.text or '' for node in element.findall('.//w:t', NS)).strip()
    return '\n'.join(paragraphs)


def is_header(cells):
    if len(cells) < 3:
        return False
    values = [re.sub(r'[^a-z]', '', value.lower()) for value in cells[:3]]
    return values[0] == 'was' and values[1] in ('bemerkung', 'bemerkungen') and values[2] in ('seite', 'seiten')


def parse(path):
    with zipfile.ZipFile(path) as archive:
        root = ET.fromstring(archive.read('word/document.xml'))

    body = root.find('.//w:body', NS)
    children = list(body) if body is not None else []
    title = ''
    blocks = []
    current = None
    abstract_open = False

    for node in children:
        if node.tag.endswith('}p'):
            value = text_of(node)
            if not value:
                continue
            if not title:
                title = value
                continue
            match = re.match(r'^abstract\s*:\s*(.*)$', value, flags=re.IGNORECASE | re.DOTALL)
            if match:
                if current is None:
                    current = {'reference': '', 'abstract': '', 'rows': []}
                current['abstract'] = match.group(1).strip()
                abstract_open = True
            elif abstract_open and current is not None:
                current['abstract'] = '\n'.join(part for part in (current['abstract'], value) if part)
            else:
                if current is None:
                    current = {'reference': value, 'abstract': '', 'rows': []}
                elif not current['rows']:
                    current['reference'] = ' '.join(part for part in (current['reference'], value) if part)
                else:
                    current = {'reference': value, 'abstract': '', 'rows': []}
            continue

        if node.tag.endswith('}tbl'):
            if current is None:
                current = {'reference': '', 'abstract': '', 'rows': []}
            for row in node.findall('./w:tr', NS):
                cells = [text_of(cell) for cell in row.findall('./w:tc', NS)]
                if len(cells) < 3 or is_header(cells):
                    continue
                values = [value.strip() for value in cells[:3]]
                if any(values):
                    current['rows'].append({'was': values[0], 'bemerkungen': values[1], 'seiten': values[2]})
            blocks.append(current)
            current = None
            abstract_open = False

    if current is not None and (current['reference'] or current['abstract'] or current['rows']):
        blocks.append(current)
    return {'site': title, 'blocks': blocks}


if __name__ == '__main__':
    print(json.dumps(parse(sys.argv[1]), ensure_ascii=False))
