"""Independent behavioral checks shipped in the QA image, not the model bundle."""
from copy import deepcopy
from datetime import date, timedelta


def check_followup(load_tool, contract):
    days = contract['default_days']
    due = contract['default_due_in_days']
    today = date.today()
    failures, checks = [], []

    def lead(index, age, stage='new'):
        return {'id': f'11111111-1111-4111-8111-{index:012d}', 'name': f'Lead {index}',
                'stage': stage, 'last_contact_date': (today - timedelta(days=age)).isoformat()}

    a, b, c = lead(1, days), lead(2, days + 1, 'contacted'), lead(3, days - 1)
    missing, invalid, future = lead(4, 100), lead(5, 100), lead(6, -1)
    missing['last_contact_date'] = None
    invalid['last_contact_date'] = 'not-a-date'
    qualified = lead(7, days + 1, 'qualified')
    leads = [a, b, c, missing, invalid, future, qualified, lead(8, 400, 'customer'), lead(9, 400, 'lost')]

    def case(name, records, tasks, inputs, expected, expected_due):
        checks.append(name)
        try:
            module = load_tool()
            assert module is not None, 'Source could not be loaded'
            snapshot = {'leads': deepcopy(records), 'tasks': deepcopy(tasks), 'companies': []}
            before = deepcopy(snapshot)
            result = module.handle(inputs, {'snapshot': snapshot})
            assert snapshot == before, 'Input snapshot was mutated'
            assert isinstance(result, dict), 'Result must be an object'
            ops = result.get('operations')
            assert isinstance(ops, list), 'operations must be a list'
            actual = [op.get('lead_id') for op in ops if isinstance(op, dict)]
            assert len(ops) == len(expected) and set(actual) == set(expected), f'Expected lead IDs {expected}; got {actual}'
            for op in ops:
                record = next(item for item in records if item['id'] == op['lead_id'])
                assert op.get('op') == 'create_followup_task', 'Only create_followup_task is permitted'
                assert op.get('title') == 'Follow up with ' + record['name'], 'Wrong follow-up title'
                assert op.get('due_date') == (today + timedelta(days=expected_due)).isoformat(), 'Wrong due date; use due_in_days, not inactivity days'
            display = result.get('display', {})
            assert isinstance(display.get('summary'), str) and display['summary'].strip(), 'Missing summary'
            assert isinstance(display.get('rows'), list) and len(display['rows']) == len(expected), 'Result rows must match proposed changes'
        except Exception as exc:
            failures.append(f'Independent check [{name}]: {type(exc).__name__}: {exc}')

    case('defaults, exact boundary, stages and invalid dates', leads, [], {}, [a['id'], b['id'], qualified['id']], due)
    case('empty workspace', [], [], {}, [], due)
    case('one selected lead', leads, [], {'lead_id': b['id']}, [b['id']], due)
    case('unknown selection never affects other leads', leads, [], {'lead_id': 'unknown'}, [], due)
    case('open tasks block; done and cancelled do not', [a, b, qualified], [
        {'lead_id': a['id'], 'status': 'open', 'title': 'Different task'},
        {'lead_id': b['id'], 'status': 'done'}, {'lead_id': qualified['id'], 'status': 'cancelled'},
    ], {}, [b['id'], qualified['id']], due)
    case('no duplicates on repeat execution', [a], [{'lead_id': a['id'], 'status': 'open'}], {}, [], due)
    case('independent inactivity and due-date inputs', [lead(10, 3), lead(11, 2)], [],
         {'days': 3, 'due_in_days': 5}, [lead(10, 3)['id']], 5)
    case('upper input limits', [lead(12, 365), lead(13, 364)], [],
         {'days': 365, 'due_in_days': 30}, [lead(12, 365)['id']], 30)
    many = [lead(i, 400) for i in range(100, 155)]
    # The application limits one invocation to 50 writes, in snapshot order.
    case('bounded bulk actions', many, [], {}, [item['id'] for item in many[:50]], due)
    return {'checks': checks, 'failures': failures, 'passed': not failures}
