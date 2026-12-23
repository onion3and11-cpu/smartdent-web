"""印出還沒錄的句數。"""
import json,os,sys
here=os.path.dirname(os.path.abspath(__file__)); v=sys.argv[1]
print('left=%d'%sum(not os.path.exists(os.path.join(here,'..','out','voice',v,l['id']+'.mp3')) for l in json.load(open(os.path.join(here,'lines.json'),encoding='utf8'))[v]))
