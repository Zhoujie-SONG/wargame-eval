"""Pure helpers; no answer key or scoring database is available here."""
import base64
import io
import json
import re


def validate_request(request):
    if not isinstance(request, dict) or set(request) != {'question_id', 'question_type', 'options', 'messages'}:
        raise ValueError('Expected the public QA request contract')
    if not isinstance(request['question_id'], str) or not 1 <= len(request['question_id']) <= 200:
        raise ValueError('Invalid question ID')
    if request['question_type'] not in ('single_choice', 'multiple_choice'):
        raise ValueError('Unsupported question type')
    options = request['options']
    if (not isinstance(options, list) or not options or len(options) != len(set(options))
            or any(not isinstance(value, str) or not re.fullmatch('[A-H]', value) for value in options)):
        raise ValueError('Invalid options')
    if not isinstance(request['messages'], list) or not request['messages']:
        raise ValueError('Missing messages')
    for message in request['messages']:
        if not isinstance(message, dict) or message.get('role') not in ('system', 'user', 'assistant'):
            raise ValueError('Invalid message')
        content = message.get('content')
        if isinstance(content, str):
            continue
        if not isinstance(content, list) or not content:
            raise ValueError('Invalid multimodal content')
        for part in content:
            if not isinstance(part, dict) or part.get('type') not in ('text', 'image_url'):
                raise ValueError('Unsupported message part')
            if part['type'] == 'text' and not isinstance(part.get('text'), str):
                raise ValueError('Invalid text part')
            if part['type'] == 'image_url' and not isinstance(part.get('image_url', {}).get('url'), str):
                raise ValueError('Invalid image part')


def public_text(messages):
    result = []
    for message in messages:
        if message.get('role') != 'user':
            continue
        content = message.get('content')
        if isinstance(content, str):
            result.append(content)
        elif isinstance(content, list):
            result.extend(part['text'] for part in content if part.get('type') == 'text')
    return '\n'.join(result)


def normalize_answer(output, question_type, options):
    if not isinstance(output, str):
        raise ValueError('Model answer is not text')
    raw = output.strip()
    try:
        value = json.loads(raw)
    except ValueError:
        value = raw
    if isinstance(value, dict):
        if set(value) != {'answer'}:
            raise ValueError('Answer JSON must contain only answer')
        value = value['answer']
    if isinstance(value, list):
        if not all(isinstance(v, str) for v in value):
            raise ValueError('Answer contains non-text choices')
        value = ','.join(value)
    if not isinstance(value, str):
        raise ValueError('Invalid answer format')
    value = value.strip().upper()
    if not re.fullmatch(r'[A-H](?:\s*[,，、]\s*[A-H])*', value):
        raise ValueError('Answer is not a choice list')
    letters = re.findall('[A-H]', value)
    if len(letters) != len(set(letters)) or not set(letters) <= set(options):
        raise ValueError('Answer choices are duplicated or unavailable')
    if question_type == 'single_choice' and len(letters) != 1:
        raise ValueError('Single-choice question requires one choice')
    return ','.join(sorted(letters))


def crop_image(image_url, box):
    """Optional tool: requires the platform-approved Pillow build; never called by default."""
    try:
        from PIL import Image
    except ImportError:
        raise RuntimeError('This image tool requires the approved Pillow runtime') from None
    match = re.fullmatch(r'data:image/(?:png|jpeg);base64,([A-Za-z0-9+/=\r\n]+)', image_url)
    if not match:
        raise ValueError('Image cropping accepts PNG/JPEG data URLs only')
    raw = base64.b64decode(match.group(1), validate=True)
    if len(raw) > 8 * 1024 * 1024:
        raise ValueError('Image is too large')
    if not isinstance(box, (tuple, list)) or len(box) != 4 or any(type(value) is not int for value in box):
        raise ValueError('Crop box must contain four integer pixel coordinates')
    with Image.open(io.BytesIO(raw)) as image:
        left, top, right, bottom = box
        if not 0 <= left < right <= image.width or not 0 <= top < bottom <= image.height:
            raise ValueError('Crop box is outside the image')
        result = image.crop(box)
        output = io.BytesIO()
        result.save(output, format='PNG')
    return 'data:image/png;base64,' + base64.b64encode(output.getvalue()).decode('ascii')
