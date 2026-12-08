import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  forwardRef,
  Host,
  Input,
  OnDestroy,
  Optional,
  Output,
  SkipSelf,
  ViewChild,
  ViewEncapsulation
} from '@angular/core';
import { ControlContainer, NG_VALUE_ACCESSOR } from '@angular/forms';
import { AppFormBaseV2 } from '../../core/app-form-base-v2';
import { AnswerModel, IAnswerData, QuestionModel } from '../../../../core/models/question.model';
import { Constants } from '../../../../core/models/constants';
import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { ILabelValuePairModel } from '../../core/label-value-pair.model';
import { IV2BottomDialogConfigButtonType } from '../../../components-v2/app-bottom-dialog-v2/models/bottom-dialog-config.model';
import { DialogV2Service } from '../../../../core/services/helper/dialog-v2.service';
import { FileItem, FileUploader } from 'ng2-file-upload';
import { AuthDataService } from '../../../../core/services/data/auth.data.service';
import { OutbreakModel } from '../../../../core/models/outbreak.model';
import { ActivatedRoute } from '@angular/router';
import { environment } from '../../../../../environments/environment';
import { ToastV2Service } from '../../../../core/services/helper/toast-v2.service';
import { AttachmentModel } from '../../../../core/models/attachment.model';
import { AttachmentDataService } from '../../../../core/services/data/attachment.data.service';
import { ReplaySubject, throwError } from 'rxjs';
import { catchError, takeUntil } from 'rxjs/operators';
import * as FileSaver from 'file-saver';
import { v4 as uuid } from 'uuid';
import { I18nService } from '../../../../core/services/helper/i18n.service';
import { LocalizationHelper } from '../../../../core/helperClasses/localization-helper';

/**
 * Flatten type
 */
enum FlattenType {
  QUESTION,
  ANSWER,
  ANSWER_MULTI_DATE,
  CATEGORY,
  MATRIX_HEADER
}

/**
 * Answer draw type
 */
enum FlattenAnswerDrawType {
  SINGLE_SELECT,
  MULTIPLE_SELECT,
  TEXT,
  NUMBER,
  DATE,
  FILE,
  MATRIX_ROW
}

/**
 * Flatten node answer draw - single select
 */
interface IFlattenNodeAnswerDrawSingleSelect {
  type: FlattenAnswerDrawType.SINGLE_SELECT;
  options: ILabelValuePairModel[];
}

/**
 * Flatten node answer draw - multiple select
 */
interface IFlattenNodeAnswerDrawMultipleSelect {
  type: FlattenAnswerDrawType.MULTIPLE_SELECT;
  options: ILabelValuePairModel[];
}

/**
 * Flatten node answer draw - text
 */
interface IFlattenNodeAnswerDrawText {
  type: FlattenAnswerDrawType.TEXT;
}

/**
 * Flatten node answer draw - number
 */
interface IFlattenNodeAnswerDrawNumber {
  type: FlattenAnswerDrawType.NUMBER;
}

/**
 * Flatten node answer draw - date
 */
interface IFlattenNodeAnswerDrawDate {
  type: FlattenAnswerDrawType.DATE;
}

/**
 * Flatten node answer draw - file
 */
interface IFlattenNodeAnswerDrawFile {
  type: FlattenAnswerDrawType.FILE;
}

/**
 * Flatten node answer draw - matrix row
 * - each row is answered like a single answer question, and its answer is stored under the row variable
 */
interface IFlattenNodeAnswerDrawMatrixRow {
  type: FlattenAnswerDrawType.MATRIX_ROW;
  options: ILabelValuePairModel[];
  question: QuestionModel;
  gridColumns: string;
}

/**
 * Allowed types
 */
type FlattenNodeAnswerDraw = IFlattenNodeAnswerDrawSingleSelect | IFlattenNodeAnswerDrawMultipleSelect | IFlattenNodeAnswerDrawText
| IFlattenNodeAnswerDrawNumber | IFlattenNodeAnswerDrawDate | IFlattenNodeAnswerDrawFile | IFlattenNodeAnswerDrawMatrixRow;

/**
 * Flatten node answer
 */
interface IFlattenNodeAnswer {
  // required
  type: FlattenType.ANSWER;
  id: string;
  level: number;
  parent: IFlattenNodeQuestion;
  oneParentIsInactive: boolean;
  name: string;
  index: number;
  definition: FlattenNodeAnswerDraw;
  collapsed: boolean;

  // might need this information if definition is FILE
  // we need them here otherwise the same uploader is used by multiple answers if question is multianswer per date
  uploader?: FileUploader;
  uploading?: boolean;
}

/**
 * Flatten node answer multi date
 */
interface IFlattenNodeAnswerMultiDate {
  // required
  type: FlattenType.ANSWER_MULTI_DATE;
  level: number;
  parent: IFlattenNodeQuestion;
  oneParentIsInactive: boolean;
  name: string;
  index: number;
  no: string;
  collapsed: boolean;
}

/**
 * Flatten node question
 */
interface IFlattenNodeQuestion {
  // required
  type: FlattenType.QUESTION;
  level: number;
  parent: IFlattenNodeAnswer;
  data: QuestionModel;
  oneParentIsInactive: boolean;
  canCollapseOrExpand: boolean;
  questionRow: number;
  no: string;
  collapsed: boolean;
  usedAnswers: number[];
  pendingAnswers: {
    [answerId: string]: true
  };

  // translated label of the option that triggered this follow-up question
  // - set only for follow-up questions of a multiple answers question, since more options (with their follow-up questions) can be selected at once
  parentAnswerLabel?: string;

  // matrix question rows (single answer questions)
  matrixRowQuestions?: QuestionModel[];
}

/**
 * Flatten node matrix header (matrix options)
 */
interface IFlattenNodeMatrixHeader {
  // required
  type: FlattenType.MATRIX_HEADER;
  level: number;
  parent: IFlattenNodeQuestion;
  oneParentIsInactive: boolean;
  options: ILabelValuePairModel[];
  gridColumns: string;
  collapsed: boolean;
}

/**
 * Flatten node category
 */
interface IFlattenNodeCategory {
  // required
  type: FlattenType.CATEGORY;
  category: string;

  // never
  collapsed?: never;
}

@Component({
  selector: 'app-form-fill-questionnaire-v2',
  templateUrl: './app-form-fill-questionnaire-v2.component.html',
  styleUrls: ['./app-form-fill-questionnaire-v2.component.scss'],
  providers: [{
    provide: NG_VALUE_ACCESSOR,
    useExisting: forwardRef(() => AppFormFillQuestionnaireV2Component),
    multi: true
  }],
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AppFormFillQuestionnaireV2Component
  extends AppFormBaseV2<{
    [variable: string]: IAnswerData[];
  }> implements OnDestroy {

  // handler for stopping take until
  protected destroyed$: ReplaySubject<boolean> = new ReplaySubject<boolean>();

  // viewport
  @ViewChild('cdkViewport') cdkViewport: CdkVirtualScrollViewport;

  // selected tab change
  // - hack fix for virtual scroll problem
  @Input() set selectedTab(selected: boolean) {
    if (
      selected &&
      this.cdkViewport
    ) {
      this.cdkViewport.scrollToIndex(0);
      this.cdkViewport.checkViewportSize();
    }
  }

  // disable validation ?
  @Input() disableValidation: boolean;

  // view only
  @Input() viewOnly: boolean;

  // hide question numbers
  @Input() hideQuestionNumbers: () => boolean;

  // questionnaire
  private _questionnaire: QuestionModel[];
  @Input() set questionnaire(questionnaire: QuestionModel[]) {
    // set data
    this._questionnaire = questionnaire;

    // flatten
    this.nonFlatToFlat(
      false,
      true
    );
  }

  // handlers
  private _nonFlatToFlatWait: number;

  // previous category rendered
  // used to not render the same category multiple times
  private _previousRenderedCategory: string;

  // handle errors
  private _errorsCount: number;
  private _errors: {
    [row: number]: IFlattenNodeQuestion
  };
  get hasErrors(): boolean {
    return this._errorsCount > 0;
  }

  // errors changed
  @Output() errorsChanged = new EventEmitter<string>();

  // flattened questions
  private _allFlattenedQuestions: (IFlattenNodeQuestion | IFlattenNodeAnswerMultiDate | IFlattenNodeAnswer | IFlattenNodeCategory | IFlattenNodeMatrixHeader)[] = [];
  flattenedQuestions: (IFlattenNodeQuestion | IFlattenNodeAnswerMultiDate | IFlattenNodeAnswer | IFlattenNodeCategory | IFlattenNodeMatrixHeader)[] = [];

  // retrieve selected outbreak - since on create, view & modify select outbreak dropdown should be disabled
  private _selectedOutbreak: OutbreakModel = this.activatedRoute.snapshot.data.outbreak;

  // loaded attachments
  loadedAttachments: {
    [attachmentId: string]: {
      loaded: boolean,
      attachment: AttachmentModel
    }
  } = {};

  // constants
  FlattenType = FlattenType;
  Constants = Constants;
  FlattenAnswerDrawType = FlattenAnswerDrawType;

  /**
   * Constructor
   */
  constructor(
    @Optional() @Host() @SkipSelf() protected controlContainer: ControlContainer,
    protected i18nService: I18nService,
    protected changeDetectorRef: ChangeDetectorRef,
    protected dialogV2Service: DialogV2Service,
    protected authDataService: AuthDataService,
    protected activatedRoute: ActivatedRoute,
    protected toastV2Service: ToastV2Service,
    protected attachmentDataService: AttachmentDataService
  ) {
    // parent
    super(
      controlContainer,
      i18nService,
      changeDetectorRef
    );
  }

  /**
   * Release resources
   */
  ngOnDestroy(): void {
    // parent
    super.onDestroy();

    // stop timers
    this.stopNonFlatToFlatWait();

    // unsubscribe other requests
    this.destroyed$.next(true);
    this.destroyed$.complete();
    this.destroyed$ = undefined;
  }

  /**
   * Write value and construct questionnaire
   */
  writeValue(value: { [p: string]: IAnswerData[] }): void {
    // initialize value if necessary
    if (!value) {
      value = {};
    }

    // set value
    super.writeValue(value);

    // flatten
    this.nonFlatToFlat(
      false,
      true
    );
  }

  /**
   * Re-render UI
   */
  detectChanges(): void {
    this.changeDetectorRef.detectChanges();
  }

  /**
   * Stop timer
   */
  private stopNonFlatToFlatWait(): void {
    if (this._nonFlatToFlatWait) {
      clearTimeout(this._nonFlatToFlatWait);
      this._nonFlatToFlatWait = undefined;
    }
  }

  /**
   * Convert non flat value to flat value
   */
  private nonFlatToFlat(
    waited: boolean,
    checkForMultiAnswerMissingValues: boolean
  ): void {
    // wait for everything to be bound
    if (
      !this.value ||
      !this._questionnaire
    ) {
      return;
    }

    // wait so we don't execute multiple times
    if (!waited) {
      // stop previous timeout
      this.stopNonFlatToFlatWait();

      // wait
      this._nonFlatToFlatWait = setTimeout(() => {
        // clear timeout
        this._nonFlatToFlatWait = undefined;

        // execute
        this.nonFlatToFlat(
          true,
          checkForMultiAnswerMissingValues
        );
      });

      // finished
      return;
    }

    // make sure all multi answer questions have the proper responses
    if (checkForMultiAnswerMissingValues) {
      this._questionnaire.forEach((question) => {
        this.fillOutValuesForMultiAnswerQuestion(question);
      });
    }

    // flatten
    this._previousRenderedCategory = undefined;
    this._errors = {};
    this._errorsCount = 0;
    this._allFlattenedQuestions = [];
    this.flatten(
      this._allFlattenedQuestions,
      this._questionnaire,
      0,
      null,
      false,
      0,
      '',
      false
    );

    // update visible
    this.flattenedQuestions = this._allFlattenedQuestions.filter((item) => !item.collapsed);

    // update errors data
    this.updateErrorsData();
  }

  /**
   * Flatten
   * @returns next question number (used to continue numbering follow-up questions of multiple selected options)
   */
  private flatten(
    accumulator: (IFlattenNodeQuestion | IFlattenNodeAnswerMultiDate | IFlattenNodeAnswer | IFlattenNodeCategory | IFlattenNodeMatrixHeader)[],
    questions: QuestionModel[],
    level: number,
    parent: IFlattenNodeAnswer,
    oneParentIsInactive: boolean,
    answerParentIndex: number,
    noPrefix: string,
    collapsed: boolean,
    parentAnswerLabel?: string,
    startNo: number = 1
  ): number {
    // question number
    let no: number = startNo;

    // no questions ?
    if (
      !questions ||
      questions.length < 1
    ) {
      return no;
    }

    // go through each question
    questions.forEach((question) => {
      // should we show inactive question ?
      // - matrix answers are stored for each row
      const hasValue = (variable: string): boolean => this.value[variable]?.length > 0 &&
        !!this.value[variable][0].value;
      if (
        question.inactive && (
          QuestionModel.isMatrix(question) ?
            !QuestionModel.getMatrixRowQuestions(question).some((rowQuestion) => hasValue(rowQuestion.variable)) :
            !hasValue(question.variable)
        )
      ) {
        // don't render it
        return;
      }

      // render category ?
      if (
        level === 0 &&
        question.category &&
        this._previousRenderedCategory !== question.category
      ) {
        // flatten category
        const flattenedCategory: IFlattenNodeCategory = {
          type: FlattenType.CATEGORY,
          category: question.category
        };

        // render category
        accumulator.push(flattenedCategory);

        // don't render the same category consecutive
        this._previousRenderedCategory = flattenedCategory.category;
      }

      // translate
      question.text = question.text ?
        this.i18nService.instant(question.text) :
        question.text;

      // flatten
      const flattenedQuestion: IFlattenNodeQuestion = {
        type: FlattenType.QUESTION,
        level,
        data: question,
        parent,
        oneParentIsInactive,
        canCollapseOrExpand: question.answers?.length > 0 || question.matrixRows?.length > 0,
        questionRow: accumulator.length,
        no: question.answerType !== Constants.ANSWER_TYPES.MARKUP.value ?
          `${noPrefix}${noPrefix ? '.' : ''}${no}` :
          undefined,
        collapsed,
        usedAnswers: [],
        pendingAnswers: {},
        parentAnswerLabel
      };

      // add to list
      accumulator.push(flattenedQuestion);

      // count only if not markup
      if (question.answerType !== Constants.ANSWER_TYPES.MARKUP.value) {
        no++;
      }

      // process question type
      switch (question.answerType) {
        case Constants.ANSWER_TYPES.SINGLE_SELECTION.value:
        case Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value:
          // attach answers if we have any
          if (question.answers?.length > 0) {
            // go through answers and map those with child questions
            const answersWithQuestionsMap: {
              [answerKey: string]: AnswerModel
            } = {};
            question.answers.forEach((answer) => {
              // translate
              answer.label = answer.label ?
                this.i18nService.instant(answer.label) :
                answer.label;

              // determine if children have questions
              if (answer.additionalQuestions?.length > 0) {
                // map for easy access later
                answersWithQuestionsMap[answer.value] = answer;
              }
            });

            // initialize value if necessary too
            if (
              !this.value[flattenedQuestion.data.variable] ||
              this.value[flattenedQuestion.data.variable].length < 1
            ) {
              this.value[flattenedQuestion.data.variable] = [{
                value: question.answerType === Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value ?
                  [] :
                  undefined
              }];
            }

            // map options
            const options: ILabelValuePairModel[] = question.answers.map((answer, localAnswerIndex) => ({
              label: answer.label,
              value: answer.value,
              order: localAnswerIndex
            }));

            // render
            const render = (answerIndex: number) => {
              // attach date if we are on root response - question
              if (
                flattenedQuestion.data.multiAnswer &&
                level === 0
              ) {
                // flatten
                accumulator.push({
                  type: FlattenType.ANSWER_MULTI_DATE,
                  level: flattenedQuestion.level + 1,
                  parent: flattenedQuestion,
                  oneParentIsInactive: (flattenedQuestion.data as QuestionModel).inactive || flattenedQuestion.oneParentIsInactive,
                  name: `${this.name}[${question.variable}][${answerIndex}].date`,
                  index: answerIndex,
                  collapsed: collapsed || flattenedQuestion.data.collapsed,
                  no: `${flattenedQuestion.no}.${answerIndex + 1}`
                });
              }

              // get item
              const item: IAnswerData = this.value[flattenedQuestion.data.variable][answerIndex];

              // flatten
              const flattenedAnswer: IFlattenNodeAnswer = {
                type: FlattenType.ANSWER,
                id: uuid(),
                level: flattenedQuestion.level + 1,
                parent: flattenedQuestion,
                oneParentIsInactive: (flattenedQuestion.data as QuestionModel).inactive || flattenedQuestion.oneParentIsInactive,
                name: `${this.name}[${question.variable}][${answerIndex}].value`,
                index: answerIndex,
                collapsed: collapsed || flattenedQuestion.data.collapsed,
                definition: question.answerType === Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value ?
                  {
                    type: FlattenAnswerDrawType.MULTIPLE_SELECT,
                    options
                  } : {
                    type: FlattenAnswerDrawType.SINGLE_SELECT,
                    options
                  }
              };

              // add to list
              flattenedQuestion.usedAnswers.push(answerIndex);
              accumulator.push(flattenedAnswer);

              // determine if we need to show other things depending on what was selected
              // multiple answer question ?
              if (question.answerType === Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value) {
                // if converted from single to multi we need to make sure we have array
                if (
                  item.value !== undefined &&
                  item.value !== null &&
                  !Array.isArray(item.value)
                ) {
                  // update value
                  item.value = [item.value];
                }

                // do we have data ?
                if (item.value?.length > 0) {
                  // go through each multiple response
                  // - follow-up questions of all selected options share the same number prefix, so continue numbering to keep numbers unique
                  let childNo: number = 1;
                  item.value.forEach((answerValue: string) => {
                    if (answersWithQuestionsMap[answerValue]) {
                      // flatten children questions
                      childNo = this.flatten(
                        accumulator,
                        answersWithQuestionsMap[answerValue].additionalQuestions,
                        flattenedAnswer.level + 1,
                        flattenedAnswer,
                        flattenedAnswer.oneParentIsInactive,
                        answerIndex,
                        `${flattenedQuestion.no}.${answerIndex + 1}`,
                        collapsed || flattenedQuestion.data.collapsed,
                        answersWithQuestionsMap[answerValue].label,
                        childNo
                      );
                    }
                  });
                }
              } else {
                // if converted from multi to single we need to revert array
                if (
                  item.value !== undefined &&
                  item.value !== null &&
                  Array.isArray(item.value)
                ) {
                  // update value
                  item.value = item.value.length === 1 ?
                    item.value[0] :
                    undefined;
                }

                // flatten
                if (answersWithQuestionsMap[item.value]) {
                  // flatten children questions
                  this.flatten(
                    accumulator,
                    answersWithQuestionsMap[item.value].additionalQuestions,
                    flattenedAnswer.level + 1,
                    flattenedAnswer,
                    flattenedAnswer.oneParentIsInactive,
                    answerIndex,
                    `${flattenedQuestion.no}.${answerIndex + 1}`,
                    collapsed || flattenedQuestion.data.collapsed
                  );
                }
              }
            };

            // determine how many answers we should generate
            if (level === 0) {
              this.value[flattenedQuestion.data.variable].forEach((_item, answerIndex) => {
                render(answerIndex);
              });
            } else {
              render(answerParentIndex);
            }
          }

          // finished
          break;

        case Constants.ANSWER_TYPES.FREE_TEXT.value:
        case Constants.ANSWER_TYPES.NUMERIC.value:
        case Constants.ANSWER_TYPES.DATE_TIME.value:
        case Constants.ANSWER_TYPES.FILE_UPLOAD.value:
          // create definition
          let definition: FlattenNodeAnswerDraw;
          if (question.answerType === Constants.ANSWER_TYPES.FREE_TEXT.value) {
            definition = {
              type: FlattenAnswerDrawType.TEXT
            };
          } else if (question.answerType === Constants.ANSWER_TYPES.NUMERIC.value) {
            definition = {
              type: FlattenAnswerDrawType.NUMBER
            };
          } else if (question.answerType === Constants.ANSWER_TYPES.DATE_TIME.value) {
            definition = {
              type: FlattenAnswerDrawType.DATE
            };
          } else if (question.answerType === Constants.ANSWER_TYPES.FILE_UPLOAD.value) {
            // define
            definition = {
              type: FlattenAnswerDrawType.FILE
            };
          }

          // initialize value if necessary too
          if (
            !this.value[flattenedQuestion.data.variable] ||
            this.value[flattenedQuestion.data.variable].length < 1
          ) {
            this.value[flattenedQuestion.data.variable] = [{
              value: undefined
            }];
          }

          // render
          const render = (answerIndex: number) => {
            // attach date if we are on root response - question
            if (
              flattenedQuestion.data.multiAnswer &&
              level === 0
            ) {
              // flatten
              accumulator.push({
                type: FlattenType.ANSWER_MULTI_DATE,
                level: flattenedQuestion.level + 1,
                parent: flattenedQuestion,
                oneParentIsInactive: (flattenedQuestion.data as QuestionModel).inactive || flattenedQuestion.oneParentIsInactive,
                name: `${this.name}[${question.variable}][${answerIndex}].date`,
                index: answerIndex,
                collapsed: collapsed || flattenedQuestion.data.collapsed,
                no: `${flattenedQuestion.no}.${answerIndex + 1}`
              });
            }

            // flatten
            const flattenedAnswer: IFlattenNodeAnswer = {
              type: FlattenType.ANSWER,
              id: uuid(),
              level: flattenedQuestion.level + 1,
              parent: flattenedQuestion,
              oneParentIsInactive: (flattenedQuestion.data as QuestionModel).inactive || flattenedQuestion.oneParentIsInactive,
              name: `${this.name}[${question.variable}][${answerIndex}].value`,
              index: answerIndex,
              definition,
              collapsed: collapsed || flattenedQuestion.data.collapsed
            };

            // file type ?
            if (flattenedAnswer.definition.type === FlattenAnswerDrawType.FILE) {
              // set data
              flattenedAnswer.uploading = false;
              flattenedAnswer.uploader = new FileUploader({
                // configure
                authToken: this.authDataService.getAuthToken(),
                url: `${environment.apiUrl}/outbreaks/${this._selectedOutbreak.id}/attachments`,
                autoUpload: true,
                headers: [{
                  name: 'platform',
                  value: 'WEB'
                }]
              });

              // don't allow multiple files to be uploaded
              // we could set queueLimit to 1, but we won't be able to replace the file that way
              (function(childFlatAnswer: IFlattenNodeAnswer) {
                childFlatAnswer.uploader.onAfterAddingFile = () => {
                  // check if we need to replace existing item
                  if (childFlatAnswer.uploader.queue.length > 1) {
                    // remove old item
                    childFlatAnswer.uploader.removeFromQueue(childFlatAnswer.uploader.queue[0]);
                  }

                  // set name property
                  childFlatAnswer.uploader.options.additionalParameter = {
                    name: childFlatAnswer.uploader.queue[0].file.name
                  };
                };

                // handle server errors
                childFlatAnswer.uploader.onErrorItem = () => {
                  // display error
                  this.toastV2Service.error('LNG_QUESTIONNAIRE_ERROR_UPLOADING_FILE');

                  // reset uploading flag
                  childFlatAnswer.uploading = false;

                  // reset
                  delete childFlatAnswer.parent.pendingAnswers[childFlatAnswer.id];

                  // validate question
                  this.validateQuestionAnswer(
                    childFlatAnswer.parent,
                    true
                  );
                };

                // handle errors when trying to upload files
                childFlatAnswer.uploader.onWhenAddingFileFailed = () => {
                  // display error
                  this.toastV2Service.error('LNG_QUESTIONNAIRE_ERROR_UPLOADING_FILE');

                  // reset
                  delete childFlatAnswer.parent.pendingAnswers[childFlatAnswer.id];
                };

                // progress handle
                childFlatAnswer.uploader.onBeforeUploadItem = () => {
                  // started uploading
                  childFlatAnswer.uploading = true;

                  // answer loading
                  childFlatAnswer.parent.pendingAnswers[childFlatAnswer.id] = true;

                  // validate question
                  this.validateQuestionAnswer(
                    childFlatAnswer.parent,
                    true
                  );

                  // update ui
                  this.detectChanges();
                };

                // everything went smoothly ?
                childFlatAnswer.uploader.onCompleteItem = (_fileItem: FileItem, response: string, status: number) => {
                  // finished uploading
                  childFlatAnswer.uploading = false;

                  // an error occurred ?
                  if (status !== 200) {
                    return;
                  }

                  // we should get a ImportableFileModel object
                  let jsonResponse;
                  try {
                    jsonResponse = JSON.parse(response);
                  } catch {
                  }
                  if (
                    !response ||
                    !jsonResponse
                  ) {
                    // show error
                    this.toastV2Service.error('LNG_QUESTIONNAIRE_ERROR_UPLOADING_FILE');

                    // reset
                    delete childFlatAnswer.parent.pendingAnswers[childFlatAnswer.id];

                    // validate question
                    this.validateQuestionAnswer(
                      childFlatAnswer.parent,
                      true
                    );

                    // finished
                    return;
                  }

                  // set file upload done
                  const attachment: AttachmentModel = new AttachmentModel(jsonResponse);
                  this.loadedAttachments[attachment.id] = {
                    loaded: true,
                    attachment
                  };

                  // set value
                  // - might fail if we do change to the structure of the questionnaire answer while uploading data
                  this.value[childFlatAnswer.parent.data.variable][childFlatAnswer.index].value = attachment.id;

                  // reset
                  delete childFlatAnswer.parent.pendingAnswers[childFlatAnswer.id];

                  // validate question
                  this.validateQuestionAnswer(
                    childFlatAnswer.parent,
                    true
                  );

                  // changed
                  this.onChange(this.value);

                  // update ui
                  this.detectChanges();
                };
              }).call(
                this,
                flattenedAnswer
              );
            }

            // add to list
            flattenedQuestion.usedAnswers.push(answerIndex);
            accumulator.push(flattenedAnswer);
          };

          // determine how many answers we should generate
          if (level === 0) {
            this.value[flattenedQuestion.data.variable].forEach((_item, answerIndex) => {
              render(answerIndex);
            });
          } else {
            render(answerParentIndex);
          }

          // finished
          break;

        case Constants.ANSWER_TYPES.MATRIX_SINGLE_SELECTION.value:
          // translate options & rows
          (question.answers || []).forEach((answer) => {
            answer.label = answer.label ?
              this.i18nService.instant(answer.label) :
              answer.label;
          });
          (question.matrixRows || []).forEach((row) => {
            row.text = row.text ?
              this.i18nService.instant(row.text) :
              row.text;
          });

          // rows are answered like single answer questions
          flattenedQuestion.matrixRowQuestions = QuestionModel.getMatrixRowQuestions(question);

          // nothing to render ?
          if (
            flattenedQuestion.matrixRowQuestions.length < 1 ||
            !(question.answers?.length > 0)
          ) {
            break;
          }

          // map options
          const matrixOptions: ILabelValuePairModel[] = question.answers.map((answer, localAnswerIndex) => ({
            label: answer.label,
            value: answer.value,
            order: localAnswerIndex
          }));

          // header and rows share the same columns: row label, options, clear button
          const gridColumns: string = `minmax(10rem, 2fr) repeat(${matrixOptions.length}, minmax(4.8rem, 1fr)) 3.2rem`;

          // render
          const renderMatrix = (answerIndex: number) => {
            // header
            accumulator.push({
              type: FlattenType.MATRIX_HEADER,
              level: flattenedQuestion.level + 1,
              parent: flattenedQuestion,
              oneParentIsInactive: question.inactive || flattenedQuestion.oneParentIsInactive,
              options: matrixOptions,
              gridColumns,
              collapsed: collapsed || flattenedQuestion.data.collapsed
            });

            // rows
            flattenedQuestion.matrixRowQuestions.forEach((rowQuestion) => {
              // initialize value if necessary
              if (!this.value[rowQuestion.variable]) {
                this.value[rowQuestion.variable] = [];
              }
              while (this.value[rowQuestion.variable].length <= answerIndex) {
                this.value[rowQuestion.variable].push({
                  value: undefined
                });
              }

              // if converted from multi to single we need to revert array
              const item: IAnswerData = this.value[rowQuestion.variable][answerIndex];
              if (Array.isArray(item.value)) {
                item.value = item.value.length === 1 ?
                  item.value[0] :
                  undefined;
              }

              // flatten
              accumulator.push({
                type: FlattenType.ANSWER,
                id: uuid(),
                level: flattenedQuestion.level + 1,
                parent: flattenedQuestion,
                oneParentIsInactive: question.inactive || flattenedQuestion.oneParentIsInactive,
                name: `${this.name}[${rowQuestion.variable}][${answerIndex}].value`,
                index: answerIndex,
                collapsed: collapsed || flattenedQuestion.data.collapsed,
                definition: {
                  type: FlattenAnswerDrawType.MATRIX_ROW,
                  options: matrixOptions,
                  question: rowQuestion,
                  gridColumns
                }
              });
            });

            // used answer
            flattenedQuestion.usedAnswers.push(answerIndex);
          };

          // matrix questions can't have multiple answers, but they can be follow-up questions of a multiple answer question
          renderMatrix(level === 0 ? 0 : answerParentIndex);

          // finished
          break;

          // markup nothing to do
          // NOTHING
      }

      // validate question, answer
      this.validateQuestionAnswer(
        flattenedQuestion,
        false
      );
    });

    // finished
    return no;
  }

  /**
   * Update questionnaire
   */
  answersWithChildrenQuestionsChanged(): void {
    // update questionnaire
    this.nonFlatToFlat(
      true,
      false
    );

    // make dirty
    this.onChange(this.value);
  }

  /**
   * Expand collapse
   */
  expandCollapse(item: IFlattenNodeQuestion): void {
    // can't collapse or expand
    if (!item.canCollapseOrExpand) {
      return;
    }

    // expand / collapse
    if (item.data.collapsed) {
      delete item.data.collapsed;
    } else {
      item.data.collapsed = true;
    }

    // redraw
    this.nonFlatToFlat(
      true,
      false
    );
  }

  /**
   * Fill out missing values
   */
  private fillOutValuesForMultiAnswerQuestion(question: QuestionModel): void {
    // multi answer ?
    // - matrix questions can't have multiple answers
    if (
      !question.multiAnswer ||
      QuestionModel.isMatrix(question)
    ) {
      return;
    }

    // add missing values
    // - try to map by date if answers already exist, maybe answer on index 2 should actually be answer 3 while on 2 we should put empty because a parent intermediary response was changed at a specific time
    const addMissingValues = (childQuestion: QuestionModel) => {
      // matrix ? => answers are stored for each row
      if (QuestionModel.isMatrix(childQuestion)) {
        QuestionModel.getMatrixRowQuestions(childQuestion).forEach((rowQuestion) => {
          addMissingValues(rowQuestion);
        });

        // finished
        return;
      }

      // must initialize ?
      if (!this.value[childQuestion.variable]) {
        this.value[childQuestion.variable] = [];
      }

      // if original variable we just need to fill out
      if (childQuestion.variable === question.variable) {
        // nothing to do since the number of items is the question ...answers length
        // jump to children
      } else {
        // fill out with dates or empty
        const oldValues = this.value[childQuestion.variable];
        const numberOfValues: number = this.value[question.variable].length;
        this.value[childQuestion.variable] = [];
        for (let childIndex = 0; childIndex < numberOfValues; childIndex++) {
          // get parent date
          let dateFormatted = this.value[question.variable][childIndex].date;
          const dateISO = dateFormatted ?
            LocalizationHelper.toMoment(dateFormatted).toISOString() :
            undefined;
          dateFormatted = dateFormatted ?
            LocalizationHelper.displayDate(dateFormatted) :
            dateFormatted;

          // if date provided, then search for child with same date
          let answerIndexDeterminedByDate: number = oldValues
            .findIndex((answer) => {
              return (
                !dateFormatted &&
                !answer.date
              ) || (
                dateFormatted &&
                answer.date &&
                LocalizationHelper.displayDate(answer.date) === dateFormatted
              );
            });

          // found our item ?
          if (answerIndexDeterminedByDate > -1) {
            this.value[childQuestion.variable].push(oldValues.splice(answerIndexDeterminedByDate, 1)[0]);
          } else {
            // fill with next empty...
            answerIndexDeterminedByDate = oldValues.findIndex((item) => !item.date);
            if (answerIndexDeterminedByDate > -1) {
              this.value[childQuestion.variable].push({
                date: dateISO,
                value: oldValues.splice(answerIndexDeterminedByDate, 1)[0].value
              });
            } else {
              // fill with empty
              this.value[childQuestion.variable].push({
                date: dateISO,
                value: undefined
              });
            }
          }
        }
      }

      // check children
      (childQuestion.answers || []).forEach((childAnswer) => {
        if (childAnswer.additionalQuestions?.length > 0) {
          childAnswer.additionalQuestions.forEach((cQuestion) => {
            addMissingValues(cQuestion);
          });
        }
      });
    };

    // must initialize ?
    if (!this.value[question.variable]) {
      this.value[question.variable] = [];
    }

    // add missing indexes - used by multi-answer so responses from other questions match as index, otherwise they won't be matched properly after selection
    // - if one child question appears when an answer is selected, if on one date we select it while on other we don't...the index won't match anymore
    addMissingValues(question);
  }

  /**
   * Determine variables under a multi question
   */
  private determineMultiQuestionVariables(rootQuestion: QuestionModel): string[] {
    // - remove answer from multi answer question... should remove child array items too
    // opposite of fillOutValuesForMultiAnswerQuestion
    // determine all variables for which we need to remove answers
    const variables: string[] = [];
    const determineVariables = (question: QuestionModel) => {
      // matrix ? => answers are stored for each row
      if (QuestionModel.isMatrix(question)) {
        QuestionModel.getMatrixRowQuestions(question).forEach((rowQuestion) => {
          variables.push(rowQuestion.variable);
        });

        // finished
        return;
      }

      // add to list
      variables.push(question.variable);

      // check children
      (question.answers || []).forEach((answer) => {
        (answer.additionalQuestions || []).forEach((cQuestion) => {
          determineVariables(cQuestion);
        });
      });
    };

    // start from root
    determineVariables(rootQuestion);

    // finished
    return variables;
  }

  /**
   * On change multi date
   */
  onChangeMultiDate(item: IFlattenNodeAnswerMultiDate): void {
    // add to list of items to update
    const variables: string[] = this.determineMultiQuestionVariables(item.parent.data);

    // update children dates too...
    // those on the same indexes
    variables.forEach((variable) => {
      if (this.value[variable].length > item.index) {
        this.value[variable][item.index].date = this.value[item.parent.data.variable][item.index].date ?
          LocalizationHelper.toMoment(this.value[item.parent.data.variable][item.index].date) :
          this.value[item.parent.data.variable][item.index].date;
      }
    });

    // validate
    this.validateQuestionAnswer(
      item.parent,
      true
    );

    // change
    this.onChange(this.value);
  }

  /**
   * Add multi answer
   */
  addMultiAnswer(item: IFlattenNodeQuestion): void {
    // add to list of items to add data
    const variables: string[] = this.determineMultiQuestionVariables(item.data);
    variables.forEach((variable) => {
      this.value[variable].splice(0, 0, {
        date: undefined,
        value: undefined
      });
    });

    // re-render
    this.nonFlatToFlat(
      true,
      false
    );

    // trigger on change
    this.onChange(this.value);

    // update ui
    this.detectChanges();
  }

  /**
   * Remove item
   */
  removeMultiAnswer(item: IFlattenNodeAnswerMultiDate): void {
    this.dialogV2Service
      .showConfirmDialog({
        config: {
          title: {
            get: () => 'LNG_COMMON_LABEL_ATTENTION_REQUIRED'
          },
          message: {
            get: () => 'LNG_DIALOG_CONFIRM_REMOVE_MULTI_ANSWER'
          }
        }
      })
      .subscribe((response) => {
        // canceled ?
        if (response.button.type === IV2BottomDialogConfigButtonType.CANCEL) {
          // finished
          return;
        }

        // add to list of items to clear up
        const variables: string[] = this.determineMultiQuestionVariables(item.parent.data);

        // clean up
        variables.forEach((variable) => {
          if (this.value[variable].length > item.index) {
            this.value[variable].splice(item.index, 1);
          }
        });

        // re-render
        this.nonFlatToFlat(
          true,
          false
        );

        // trigger on change
        this.onChange(this.value);

        // update ui
        this.detectChanges();
      });
  }

  /**
   * Validate question
   */
  private validateQuestionAnswer(
    flatQuestion: IFlattenNodeQuestion,
    updateErrorsData: boolean
  ): void {
    // validation disabled ?
    if (this.disableValidation) {
      // reset errors
      if (this._errorsCount > 0) {
        this._errors = {};
        this.updateErrorsData();
      }

      // finished
      return;
    }

    // no need to validate ?
    if (
      flatQuestion.data?.inactive ||
      flatQuestion.oneParentIsInactive
    ) {
      // finished
      return;
    }

    // check all answers
    let isValid: boolean = true;
    const answers: IAnswerData[] = (this.value[flatQuestion.data.variable] || []);
    if (QuestionModel.isMatrix(flatQuestion.data)) {
      // matrix ? => if required, each row must be answered
      isValid = !flatQuestion.data.required ||
        !flatQuestion.matrixRowQuestions?.length ||
        !flatQuestion.data.answers?.length ||
        flatQuestion.usedAnswers.every((answerIndex) => flatQuestion.matrixRowQuestions.every((rowQuestion) => {
          const value = this.value[rowQuestion.variable]?.[answerIndex]?.value;
          return !!value ||
            value === 0;
        }));
    } else {
      for (let answerIndex = 0; answerIndex < flatQuestion.usedAnswers.length; answerIndex++) {
        // retrieve answer
        const answer: IAnswerData = answers[flatQuestion.usedAnswers[answerIndex]];

        // something went wrong
        if (!answer) {
          return;
        }

        // validate
        if (
          Object.keys(flatQuestion.pendingAnswers).length > 0 ||
          (
            flatQuestion.data.multiAnswer && (
              answer.value ||
              answer.value === 0
            ) && (
              flatQuestion.data.answerType !== Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value ||
              answer.value.length > 0
            ) &&
            !answer.date
          ) || (
            flatQuestion.data.required && (
              (
                !answer.value &&
                answer.value !== 0
              ) || (
                flatQuestion.data.answerType === Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value &&
                answer.value.length < 1
              )
            )
          )
        ) {
          // not valid
          isValid = false;

          // stop
          break;
        }
      }
    }

    // valid ?
    let somethingChanged: boolean = false;
    if (isValid) {
      if (this._errors[flatQuestion.questionRow]) {
        // cleanup
        delete this._errors[flatQuestion.questionRow];

        // something changed
        somethingChanged = true;
      }
    } else {
      if (!this._errors[flatQuestion.questionRow]) {
        // put error
        this._errors[flatQuestion.questionRow] = flatQuestion;

        // something changed
        somethingChanged = true;
      }
    }

    // reconstruct errors html
    // - count errors
    if (
      updateErrorsData &&
      somethingChanged
    ) {
      this.updateErrorsData();
    }
  }

  /**
   * Update errors data
   */
  private updateErrorsData(): void {
    // determine and count errors
    const errors: IFlattenNodeQuestion[] = Object.values(this._errors);
    this._errorsCount = errors.length;

    // construct errors html
    let errorsString: string = '';
    errors.forEach((error) => {
      errorsString += `<br/>- ${this.i18nService.instant('LNG_COMMON_LABEL_ROW')} ${error.no}`;
    });

    // make sure we update control
    if (!this.viewOnly) {
      this.control?.updateValueAndValidity();
    }

    // emit errors updated
    this.errorsChanged.emit(errorsString);
  }

  /**
   * On change
   */
  onChangeValue(item: IFlattenNodeAnswer): void {
    // validate
    this.validateQuestionAnswer(
      item.parent,
      true
    );

    // make dirty
    this.onChange(this.value);
  }

  /**
   * Clear matrix row answer
   */
  clearMatrixRowValue(item: IFlattenNodeAnswer): void {
    // nothing to do ?
    if (item.definition.type !== FlattenAnswerDrawType.MATRIX_ROW) {
      return;
    }

    // clear
    this.value[item.definition.question.variable][item.index].value = undefined;

    // validate & make dirty
    this.onChangeValue(item);
  }

  /**
   * Load attachment
   */
  loadFileData(item: IFlattenNodeAnswer): void {
    // nothing to do ?
    const fileID: string = this.value[item.parent.data.variable][item.index].value;
    if (
      !fileID ||
      this.loadedAttachments[fileID]
    ) {
      return;
    }

    // retrieve attachment
    this.loadedAttachments[fileID] = {
      loaded: false,
      attachment: null
    };

    // retrieve file
    this.attachmentDataService
      .getAttachment(
        this._selectedOutbreak.id,
        fileID
      )
      .pipe(
        // handle error
        catchError((err) => {
          // show error
          this.toastV2Service.error(err);

          // something went wrong
          this.loadedAttachments[fileID].loaded = true;

          // send error down the road
          return throwError(err);
        }),

        // should be the last pipe
        takeUntil(this.destroyed$)
      )
      .subscribe((attachment: AttachmentModel) => {
        // update
        this.loadedAttachments[attachment.id].attachment = attachment;
        this.loadedAttachments[attachment.id].loaded = true;

        // update ui
        this.detectChanges();
      });
  }

  /**
   * Download attachment
   */
  downloadAttachment(attachment: AttachmentModel): void {
    this.attachmentDataService
      .downloadAttachment(
        this._selectedOutbreak.id,
        attachment.id
      )
      .pipe(
        // handle error
        catchError((err) => {
          // show error
          this.toastV2Service.error(err);

          // send error down the road
          return throwError(err);
        }),

        // should be the last pipe
        takeUntil(this.destroyed$)
      )
      .subscribe((blob) => {
        FileSaver.saveAs(
          blob,
          attachment.name
        );
      });
  }

  /**
   * Remove attachment
   */
  removeAttachment(
    item: IFlattenNodeAnswer,
    uploaderInput: any
  ): void {
    this.dialogV2Service
      .showConfirmDialog({
        config: {
          title: {
            get: () => 'LNG_COMMON_LABEL_ATTENTION_REQUIRED'
          },
          message: {
            get: () => 'LNG_DIALOG_CONFIRM_REMOVE_ATTACHMENT'
          }
        }
      })
      .subscribe((response) => {
        // canceled ?
        if (response.button.type === IV2BottomDialogConfigButtonType.CANCEL) {
          // finished
          return;
        }

        // we should remove file from server ?
        // - at a later time

        // reset value
        this.value[item.parent.data.variable][item.index].value = '';
        item.uploader.clearQueue();
        uploaderInput.value = '';

        // update errors in case this item was required
        this.validateQuestionAnswer(
          item.parent,
          true
        );

        // change
        this.onChange(this.value);

        // update ui
        this.detectChanges();
      });
  }
}
