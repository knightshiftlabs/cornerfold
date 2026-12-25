# Makes the Excel and PowerPoint files the tests open: like the ones people have, and small.
# Needs: pip install xlsxwriter python-pptx pillow. Run it in this folder: python3 make.py
import datetime, io, random
import xlsxwriter
from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.chart.data import BubbleChartData, CategoryChartData, XyChartData
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.util import Inches, Pt

random.seed(4)
picture = Image.new('RGB', (240, 60), '#223344')
ImageDraw.Draw(picture).rectangle((10, 10, 50, 50), fill='#ffcc33')
logo = io.BytesIO()
picture.save(logo, 'PNG')
def book(n): return xlsxwriter.Workbook(n + '.xlsx')

w=book('invoice'); s=w.add_worksheet('Invoice')
F=lambda **k: w.add_format(k)
s.set_column('A:A',6); s.set_column('B:B',38); s.set_column('C:C',10); s.set_column('D:F',14)
s.merge_range('A1:F1','TAX INVOICE',F(bold=1,font_size=18,align='center',valign='vcenter',bg_color='#1F3864',font_color='white')); s.set_row(0,32)
s.write('A3','Billed to',F(bold=1)); s.merge_range('A4:C6','Asha Interiors Pvt Ltd\n14 MG Road, Sector 62\nNoida 201309',F(text_wrap=1,valign='top',border=1))
s.write('E3','Invoice no.'); s.write('F3','INV-0042',F(align='right')); s.write('E4','Date'); s.write_datetime('F4',datetime.datetime(2026,12,25),F(num_format='dd-mmm-yyyy',align='right'))
h=F(bold=1,bg_color='#D9E2F3',border=1,align='center',valign='vcenter',text_wrap=1)
for i,t in enumerate(['No.','Description of goods and services','Quantity','Rate','Amount','GST 18%']): s.write(7,i,t,h)
s.set_row(7,30)
rs=F(border=1,num_format='[$₹-4009]#,##0.00'); c=F(border=1); cw=F(border=1,text_wrap=1)
rows=[('Gypsum board 12.5 mm, 1220 x 2440, moisture resistant',120,745.5),('Metal stud 70 mm',340,212),('Joint compound 20 kg',18,960),('Labour for partition works on the second floor including finishing and touch up',1,84500)]
for i,(d,q,r) in enumerate(rows):
    y=8+i; s.write(y,0,i+1,c); s.write(y,1,d,cw); s.write(y,2,q,c); s.write(y,3,r,rs); s.write_formula(y,4,f'=C{y+1}*D{y+1}',rs,q*r); s.write_formula(y,5,f'=E{y+1}*0.18',rs,q*r*.18)
t=sum(q*r for _,q,r in rows); b=F(bold=1,border=1,num_format='[$₹-4009]#,##0.00',bg_color='#FFF2CC')
s.merge_range('A13:D13','Total',F(bold=1,border=1,align='right',bg_color='#FFF2CC')); s.write('E13',t,b); s.write('F13',t*.18,b)
s.write('A15','Amounts in rupees. Pay within 30 days.',F(italic=1,font_color='#7F7F7F'))
s.set_footer('&LAsha Interiors&CPage &P of &N&R&D'); w.close()
w=book('sales'); s=w.add_worksheet('Sales by month')
mon=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
data=[[st]+[random.randint(20000,990000) for _ in mon] for st in ['Delhi NCR','Uttar Pradesh','Rajasthan','Punjab','Haryana','Himachal Pradesh','Uttarakhand','Madhya Pradesh','Jammu and Kashmir']]
s.add_table(0,0,len(data)+1,13,{'data':data,'total_row':1,'columns':[{'header':'State','total_string':'Total'}]+[{'header':m,'total_function':'sum','format':w.add_format({'num_format':'#,##0'}),'total_value':sum(d[i+1] for d in data)} for i,m in enumerate(mon)]+[{'header':'Growth','format':w.add_format({'num_format':'0.0%'})}]})
for i in range(len(data)): s.write(i+1,13,random.uniform(-.3,.5),w.add_format({'num_format':'0.0%;[Red]-0.0%'}))
s.set_column(0,0,20); s.set_column(1,12,10)
s.conditional_format(1,1,9,12,{'type':'3_color_scale'}); s.conditional_format(1,13,9,13,{'type':'data_bar'})
s2=w.add_worksheet('Notes'); s2.write('A1','A long note that runs on over the empty cells beside it, as people do in every workbook ever made.'); s2.write('A3','Cut off here because the next cell is full'); s2.write('B3','full')
s2.write('A5','Right aligned long text runs left',w.add_format({'align':'right'})); s2.write('D7','centred over neighbours text',w.add_format({'align':'center'})); s2.write('A9',12345678901234); s2.write('B9',1/3); s2.write('C9',True); s2.write('D9','#N/A'); s2.write('A10',1e-9); s2.write('B10',-0.5)
s2.write_rich_string('A12','Some ',w.add_format({'bold':1}),'bold',' and ',w.add_format({'color':'red','italic':1}),'red',' H',w.add_format({'font_script':2}),'2','O')
s2.write('A14','नमस्ते दुनिया'); s2.write('B14','中文字符'); s2.write('C14','مرحبا'); s2.write('A16','Turned',w.add_format({'rotation':90,'border':1})); s2.write('B16','Slanted',w.add_format({'rotation':45,'border':1})); s2.write('C16','Down',w.add_format({'rotation':-90,'border':1})); s2.write('D16','Stack',w.add_format({'rotation':270,'border':1}))
s2.set_row(15,70); hid=w.add_worksheet('Secret'); hid.write('A1','hidden words'); hid.hide(); w.close()
w=xlsxwriter.Workbook('charts.xlsx'); s=w.add_worksheet('Data')
cats=['Delhi','Mumbai','Chennai','Kolkata','Pune']; a=[120,95,70,64,88]; b=[80,110,62,71,45]; c=[-12,20,8,-5,14]
s.write_row(0,0,['City','2025','2026','Change']); 
for i in range(5): s.write_row(i+1,0,[cats[i],a[i],b[i],c[i]])
def ch(t,pos,sub=None,cols=(1,2),**k):
    x=w.add_chart({'type':t,**({'subtype':sub} if sub else {})})
    for q in cols: x.add_series({'name':['Data',0,q],'categories':['Data',1,0,5,0],'values':['Data',1,q,5,q],**k})
    x.set_title({'name':f'{t} {sub or ""}'.strip()}); s.insert_chart(pos,x); return x
ch('column','F1').set_y_axis({'name':'Orders','num_format':'#,##0'}); ch('bar','N1','stacked',data_labels={'value':1}); ch('line','F17',marker={'type':'circle'}); ch('pie','N17',cols=(1,),data_labels={'percentage':1,'category':1})
ch('doughnut','F33',cols=(1,)); ch('area','N33','percent_stacked'); ch('column','F49',cols=(3,)); ch('radar','N49','filled')
x=w.add_chart({'type':'column'}); x.add_series({'name':'2025','categories':['Data',1,0,5,0],'values':['Data',1,1,5,1]}); y=w.add_chart({'type':'line'}); y.add_series({'name':'Change','categories':['Data',1,0,5,0],'values':['Data',1,3,5,3],'y2_axis':1}); x.combine(y); x.set_title({'name':'Two axes'}); s.insert_chart('A17',x,{'x_scale':.7})
cs=w.add_chartsheet('Chart'); z=w.add_chart({'type':'scatter','subtype':'smooth_with_markers'}); z.add_series({'categories':['Data',1,1,5,1],'values':['Data',1,2,5,2]}); cs.set_chart(z)
s.insert_image('A34','logo.png',{'image_data':logo}); s.insert_textbox('A44','A text box on the sheet\nwith two lines',{'width':250,'height':70,'fill':{'color':'#FFF2CC'},'line':{'color':'#BF9000'}}); w.close()
p=Presentation(); 
def slide(kind,data,title):
    s=p.slides.add_slide(p.slide_layouts[5]); s.shapes.title.text=title
    c=s.shapes.add_chart(kind,Inches(.5),Inches(1.5),Inches(9),Inches(5.5),data).chart; c.has_legend=True; c.legend.position=XL_LEGEND_POSITION.BOTTOM; c.legend.include_in_layout=False; return c
d=CategoryChartData(); d.categories=cats; d.add_series('2025',a); d.add_series('2026',b)
slide(XL_CHART_TYPE.COLUMN_CLUSTERED,d,'Columns'); c=slide(XL_CHART_TYPE.BAR_STACKED,d,'Stacked bars'); c.plots[0].has_data_labels=True
slide(XL_CHART_TYPE.LINE_MARKERS,d,'Lines'); e=CategoryChartData(); e.categories=cats; e.add_series('Share',[.3,.25,.2,.15,.1]); c=slide(XL_CHART_TYPE.PIE,e,'Pie'); c.plots[0].has_data_labels=True; c.plots[0].data_labels.number_format='0%'; c.plots[0].data_labels.number_format_is_linked=False
x=XyChartData(); q=x.add_series('Points'); [q.add_data_point(i,i*i%7) for i in range(9)]; slide(XL_CHART_TYPE.XY_SCATTER,x,'Scatter')
bb=BubbleChartData(); q=bb.add_series('Bubbles'); [q.add_data_point(i,i*i%7,i+1) for i in range(7)]; slide(XL_CHART_TYPE.BUBBLE,bb,'Bubbles')
s=p.slides.add_slide(p.slide_layouts[5]); s.shapes.title.text='A table'; t=s.shapes.add_table(5,4,Inches(.7),Inches(1.8),Inches(8.6),Inches(2.5)).table
for r in range(5):
    for c in range(4): t.cell(r,c).text=['City','2025','2026','Change'][c] if r==0 else str([cats,a,b,[-12,20,8,-5,14]][c][r-1])
s=p.slides.add_slide(p.slide_layouts[1]); s.shapes.title.text='Bullets and levels'; f=s.placeholders[1].text_frame; f.text='First point with enough words to wrap on to a second line, as they do'
for l,t in ((1,'Second level'),(2,'Third level'),(0,'Back to the first'),(1,'नमस्ते, हिंदी में भी')): q=f.add_paragraph(); q.text=t; q.level=l

s=p.slides.add_slide(p.slide_layouts[6]); t=s.shapes.add_textbox(Inches(.5),Inches(.3),Inches(9),Inches(6)).text_frame
for i,x in enumerate(['Area = π r², Δx ≤ 5 µm, α → β','✓ done ✗ not ● ■ ▲ ◆ ★','Ελληνικά είναι ωραία γλώσσα','₹ 1,20,000 और हिंदी → ठीक ✓','مرحبا بالعالم','总计金额']):
    q=t.paragraphs[0] if i==0 else t.add_paragraph(); r=q.add_run(); r.text=x; r.font.size=Pt(24)
p.save('deck.pptx')

w=book('letterhead'); s=w.add_worksheet('Quote')
s.set_header('&L&G&RQuotation',{'image_left':'logo.png','image_data_left':logo}); s.set_footer('&CPage &P of &N'); s.set_margins(top=1.3,bottom=1.2)
for i in range(12): s.write_row(i,0,[f'Item {i+1}',i*10,i*250.5])
w.close()
