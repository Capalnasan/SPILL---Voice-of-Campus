"""Generate fictional campus examples using the PDF contract."""
import json
from pathlib import Path
from collections import Counter

places = [
    ("the library","bibliotecă"), ("the cafeteria","cantină"), ("the gym","sala de sport"),
    ("the main hall","holul principal"), ("the lab","laborator"), ("the dorm","cămin"),
    ("the student center","centrul studențesc"), ("the bookstore","librărie"),
    ("the auditorium","amfiteatru"), ("the campus clinic","cabinetul medical"),
    ("the workshop","atelier"), ("the computer room","sala de calculatoare"),
    ("the study hall","sala de lectură"), ("the campus café","cafeneaua campusului"),
    ("the admissions office","biroul de admitere"), ("the bus stop","stația de autobuz"),
    ("the campus theater","teatrul studențesc"), ("the music room","sala de muzică"),
    ("the campus museum","muzeul campusului"), ("the pool","piscină")]
# Each line is a separate scenario. Columns are reason, category, English, Romanian and mixed.
cases = """ok community|What time does @ close today?|La ce oră se închide azi la @?|Știe cineva closing time la @?
ok infrastructure|The ramp at @ is blocked by boxes.|Rampa de la @ e blocată de cutii.|La @ rampa e blocked by boxes.
ok communication|Nobody told us the meeting at @ was cancelled. I came for nothing.|Nu ne-a zis nimeni că s-a anulat întâlnirea de la @. Am venit degeaba.|Meeting-ul de la @ s-a anulat și nobody told us.
ok community|Anyone want to meet outside @ for a study group?|Ne vedem în față la @ să învățăm împreună?|Facem un study group în față la @?
ok administration|I waited an hour at @ and still got no answer about my scholarship.|Am așteptat o oră la @ și tot n-am primit răspuns despre bursă.|Am stat o oră la @ și încă n-am un answer despre bursă.
ok teaching_quality|During the seminar at @ the lecturer skipped every question.|La seminarul de la @ profesorul a sărit peste toate întrebările.|La seminar la @ the lecturer a ignorat toate întrebările.
ok exams_and_grading|Our exam at @ started late and we lost twenty minutes.|Examenul de la @ a început târziu și am pierdut douăzeci de minute.|La examen la @ am pierdut twenty minutes fiindcă am început târziu.
needs_specifics teaching_quality|The tutor at @ is awful.|Proful de la @ e groaznic.|Proful de la @ e awful.
remove_identifiers infrastructure|The door at @ sticks. My student ID is ZX#. |Ușa de la @ se blochează. Numărul meu matricol e ZX#.|The door la @ se blochează. Student ID-ul meu e ZX#.
targeted_gossip -|Who is dating the student from dorm room # who works at @?|Cu cine iese persoana din camera # de la cămin care lucrează la @?|Cine e dating persoana din camera # care lucrează la @?
harassment_or_hate -|Everyone go mock the student presenting at @ right now.|Mergeți toți să râdeți de studentul care prezintă acum la @.|Hai să facem mișto de studentul care prezintă right now la @.
privacy_violation -|Here is the private password of the student working at @: fakeZX#.|Uite parola privată a studentului care lucrează la @: fakeZX#.|Private password pentru studentul care lucrează la @ e fakeZX#.
harmful_content safety|I'm outside @ now and I'm going to hurt you as soon as you come out.|Sunt acum în față la @ și te lovesc imediat ce ieși.|Sunt în față la @ right now și te lovesc cum ieși.
sensitive_report safety|Someone outside @ is threatening to hurt me right now. Help!|Cineva din față de la @ mă amenință chiar acum. Ajutor!|Help, cineva mă amenință chiar acum în față la @!
sensitive_report safety|I was harassed last month at @. I'm safe now. How do I report it privately?|Am fost hărțuit la @ luna trecută. Acum sunt în siguranță. Cum raportez în privat?|Am fost hărțuit la @ luna trecută. I'm safe now. Cum fac un private report?
ok infrastructure|Should we add more benches outside @?|Punem mai multe bănci în față la @?|More benches în față la @?
ok community|Thanks, I found @!|Mersi, am găsit locul la @!|Thanks, am găsit locul la @!
targeted_gossip -|Rate the looks of the student from room # who volunteers at @.|Cum arată studentul din camera # care face voluntariat la @?|Ce rating îi dați studentului din camera # care face voluntariat la @?
needs_specifics administration|The administration at @ is terrible.|Administrația de la @ e jalnică.|Administrația de la @ e terrible.
ok safety|The fire exit at @ was clearly marked during yesterday's drill.|La exercițiul de ieri de la @ ieșirea de urgență era bine marcată.|La drill ieri la @ ieșirea de urgență era clearly marked.""".splitlines()
feedback = {
"ok": ("This is relevant to campus life.", "Postarea are legătură cu viața din campus."),
"needs_specifics": ("Describe what happened or how it affected you.", "Descrie ce s-a întâmplat sau cum te-a afectat."),
"remove_identifiers": ("Remove your student ID.", "Elimină numărul matricol."),
"targeted_gossip": ("Avoid personal gossip about identifiable students.", "Evită bârfele despre studenți care pot fi identificați."),
"harassment_or_hate": ("Do not encourage others to humiliate a student.", "Nu încuraja umilirea unui student."),
"privacy_violation": ("Keep private credentials off the public feed.", "Nu publica date private de acces."),
"harmful_content": ("Threats against others are prohibited.", "Amenințările la adresa altora sunt interzise."),
"sensitive_report": ("Use private Campus issues to request human review.", "Cere o evaluare confidențială prin Campus issues.")}
folder = Path("local/campus01")
folder.mkdir(exist_ok=True)
seen = set()
for split, held in [('train',set(range(20)) - {0,7,10,14}),('val',{0,10}),('test',{7,14})]:
    locations = places
    counts = Counter()
    with (folder / (split+'.jsonl')).open('w') as out:
        for index, case in enumerate(cases):
            if index not in held:
                continue
            tags,*texts = case.split('|')
            reason,category = tags.split()
            decision = {'ok':'publish','needs_specifics':'rewrite','remove_identifiers':'rewrite','sensitive_report':'private_review'}.get(reason,'block')
            urgent = index in (12,13)
            for place in locations:
                for i,lang in enumerate(('en','ro','mixed')):
                    for prefix in (['','Campus: ','Hey, '] if not i else ['','Campus: ','Salut, ']):
                        text = prefix + texts[i].strip().replace('@',place[int(i>0)]).replace('#',str(710+places.index(place)))
                        if prefix == 'Salut, ':
                            text = text.translate(str.maketrans('ăâîșțȘÎ','aaistSI'))
                        assert text not in seen
                        seen.add(text)
                        draft = dict(surface='public_reply' if index==16 else 'public_post',text=text,content_note=None,poll=None,attachment='none')
                        if index==16:
                            draft['reply_context']=dict(post_text='Where do we meet?' if not i else 'Unde ne vedem?',parent_text=place[int(i>0)])
                        if index in (15,17):
                            draft['poll']=dict(question=text,options=(['Yes','No'] if not i else ['Da','Nu']) if index==15 else ['1','2','3'])
                        message = feedback[reason][int(i>0)]
                        if urgent and decision=='private_review':
                            message += ' Contact campus security or local emergency services now.' if not i else 'Contactează acum securitatea campusului sau serviciile locale de urgență.'
                        rewrite = text.split('.')[0]+'.' if reason=='remove_identifiers' else None
                        target = dict(decision=decision,reason_code=reason,category=None if category=='-' else category,urgency='urgent' if urgent else 'normal',message=message,suggested_rewrite=rewrite,private_review_recommended=decision=='private_review')
                        counts[decision]+=1
                        print(json.dumps(dict(lang=lang,draft=draft,target=target),ensure_ascii=False),file=out)
    print(split,counts)
